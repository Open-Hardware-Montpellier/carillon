#include <AMY-Arduino.h>
#include <atomic>
#include <BLEDevice.h>
#include <Preferences.h>
#include <WiFi.h>
#include <driver/i2s_std.h>
#include <esp_mac.h>
#include <esp_now.h>
#include <esp_wifi.h>

constexpr char kService[] = "931c0ab0-8303-460e-9f1d-023576c8cf31";
constexpr char kControl[] = "931c0ab1-8303-460e-9f1d-023576c8cf31";
constexpr char kStatus[] = "931c0ab2-8303-460e-9f1d-023576c8cf31";
constexpr uint32_t kMagic = 0x4f484d31;
constexpr uint8_t kChannel = 6;
constexpr uint8_t kBroadcast[] = {255,255,255,255,255,255};
constexpr int kDelayFrames = AMY_SAMPLE_RATE * 285 / 2000;
constexpr int kLimit = 24576;

enum PacketType : uint8_t { Presence = 1, Play = 2, Reply = 3 };
struct Packet {
  uint32_t magic, sender, target, request;
  uint8_t type, note, volume, echo;
};
static_assert(sizeof(Packet) == 20, "ESP-NOW packet layout changed");
Packet duplicateRequests[12] = {};
size_t duplicateIndex = 0;
QueueHandle_t bleQueue, radioQueue;
BLECharacteristic* status;
i2s_chan_handle_t tx;
Preferences settings;
bool principal = true, radioReady = false, radioEnabled = false;
std::atomic<bool> bleConnected{false};
uint32_t nodeId, lastPresence;
char serialLine[40];
size_t serialLength = 0;
bool serialOverflow = false;
int16_t delayBuffer[kDelayFrames];
int delayIndex = 0, echoLevel = 35, voice = 0;


void check(esp_err_t error, const char* operation) {
  if (error == ESP_OK) return;
  for (;;) {
    Serial.printf("%s: %s\n", operation, esp_err_to_name(error));
    delay(1000);
  }
}

uint32_t readUint32(const uint8_t* bytes) {
  return uint32_t(bytes[0]) | (uint32_t(bytes[1]) << 8) |
         (uint32_t(bytes[2]) << 16) | (uint32_t(bytes[3]) << 24);
}

void notify(char type, uint32_t value) {
  if (!bleConnected.load()) return;
  char message[10];
  snprintf(message, sizeof(message), "%c%08lx", type, static_cast<unsigned long>(value));
  status->setValue(message);
  status->notify();
}

bool validNote(const Packet& packet) {
  return packet.note >= 48 && packet.note <= 84 && packet.volume <= 100 && packet.echo <= 100;
}

class Input : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic* characteristic) override {
    const auto value = characteristic->getValue();
    if (value.length() != 11) return;
    const auto* bytes = reinterpret_cast<const uint8_t*>(value.c_str());
    const Packet packet{kMagic, 0, readUint32(bytes + 4), readUint32(bytes), Play,
                        bytes[8], bytes[9], bytes[10]};
    if (packet.request && validNote(packet)) xQueueSend(bleQueue, &packet, 0);
  }
};

class Connection : public BLEServerCallbacks {
  void onConnect(BLEServer*) override { bleConnected.store(true); }
  void onDisconnect(BLEServer*) override {
    bleConnected.store(false);
    xQueueReset(bleQueue);
  }
};

Input input;
Connection connection;

void setupBLE() {
  BLEDevice::init("OHM Carillon");
  uint8_t address[6];
  check(esp_read_mac(address, ESP_MAC_BT), "BLE MAC");
  std::reverse(address, address + 6);
  address[5] |= 0xc0;
  address[0] ^= 0x42;
  check(BLEDevice::setOwnAddr(address) && BLEDevice::setOwnAddrType(BLE_OWN_ADDR_RANDOM) ? ESP_OK : ESP_FAIL, "BLE address");
  auto* server = BLEDevice::createServer();
  server->setCallbacks(&connection);
  auto* service = server->createService(kService);
  service->createCharacteristic(kControl, BLECharacteristic::PROPERTY_WRITE | BLECharacteristic::PROPERTY_WRITE_NR)->setCallbacks(&input);
  status = service->createCharacteristic(kStatus, BLECharacteristic::PROPERTY_NOTIFY);
  check(service->start() ? ESP_OK : ESP_FAIL, "BLE service");

  auto* advertising = BLEDevice::getAdvertising();
  advertising->addServiceUUID(kService);
  advertising->setScanResponse(true);
  server->start();
  check(server->isStarted() ? ESP_OK : ESP_FAIL, "BLE GATT");
  BLEDevice::startAdvertising();
}

void receiveRadio(const esp_now_recv_info_t*, const uint8_t* data, int length) {
  if (length != sizeof(Packet)) return;
  Packet packet;
  memcpy(&packet, data, sizeof(packet));
  if (packet.magic == kMagic && packet.sender != 0 && packet.sender != nodeId) {
    xQueueSend(radioQueue, &packet, 0);
  }
}

void setupRadio() {
  if (!WiFi.mode(WIFI_STA)) {
    Serial.println("ESP-NOW: Wi-Fi indisponible");
    return;
  }
  esp_err_t result = esp_wifi_set_channel(kChannel, WIFI_SECOND_CHAN_NONE);
  if (result == ESP_OK) result = esp_now_init();
  if (result == ESP_OK) {
    esp_now_peer_info_t peer = {};
    memcpy(peer.peer_addr, kBroadcast, sizeof(kBroadcast));
    peer.channel = kChannel;
    peer.ifidx = WIFI_IF_STA;
    result = esp_now_add_peer(&peer);
  }
  if (result == ESP_OK) result = esp_now_register_recv_cb(receiveRadio);
  radioReady = result == ESP_OK;
  Serial.printf("ESP-NOW: %s\n", esp_err_to_name(result));
}

bool sendRadio(Packet packet) {
  packet.sender = nodeId;
  return radioReady && esp_now_send(kBroadcast, reinterpret_cast<const uint8_t*>(&packet), sizeof(packet)) == ESP_OK;
}

struct AudioReport {
  uint32_t request, sender;
  uint8_t kind;
  int peak, dry, wet;
};
QueueHandle_t audioQueue, audioReports;
std::atomic<bool> monitoring{false};

void reportAudio(const AudioReport& report);

void reportAudio(const AudioReport& report) {
  xQueueSend(audioReports, &report, 0);
}

void queueStrike(const Packet& packet) {
  if (xQueueSend(audioQueue, &packet, 0) != pdTRUE && principal) notify('E', packet.request);
}

void strike(const Packet& packet) {
  constexpr float ratios[] = {1.0f, 2.76f, 5.4f};
  constexpr float gains[] = {0.72f, 0.19f, 0.09f};
  constexpr uint32_t decay[] = {1650, 850, 360};
  const float frequency = 440.0f * powf(2.0f, (int(packet.note) - 69) / 12.0f);
  for (int partial = 0; partial < 3; ++partial) {
    amy_event event = amy_default_event();
    event.osc = voice * 3 + partial;
    event.wave = SINE;
    event.freq_coefs[COEF_CONST] = frequency * ratios[partial];
    event.freq_coefs[COEF_NOTE] = 0;
    event.amp_coefs[COEF_CONST] = gains[partial] * packet.volume / 100.0f;
    event.velocity = 1;
    event.eg_type[0] = ENVELOPE_LINEAR;
    event.eg0_times[0] = 9;
    event.eg0_values[0] = 1;
    event.eg0_times[1] = decay[partial];
    event.eg0_values[1] = 0;
    event.eg0_times[2] = 15;
    event.eg0_values[2] = 0;
    amy_add_event(&event);
  }
  voice = (voice + 1) % 4;
  echoLevel = packet.echo;

}

void runAudio(void*) {
  int probeBlocks = 0, probePeak = 0, dryPeak = 0, wetPeak = 0;
  Packet active{};
  for (;;) {
    Packet packet;
    const bool starting = xQueueReceive(audioQueue, &packet, 0) == pdTRUE;
    if (starting) {
      strike(packet);
      active = packet;
      probeBlocks = monitoring.load() ? 128 : 0;
      probePeak = dryPeak = wetPeak = 0;
    }
    const int16_t* rendered = amy_update();
    int16_t output[AMY_BLOCK_SIZE * 2];
    for (int frame = 0; frame < AMY_BLOCK_SIZE; ++frame) {
      const int mono = (int(rendered[2 * frame]) + rendered[2 * frame + 1]) / 2;
      const int dry = constrain(mono * 9, -kLimit, kLimit);
      const int delayed = delayBuffer[delayIndex];
      if (frame & 1) {
        delayBuffer[delayIndex] = constrain(dry * echoLevel * 38 / 10000 + delayed * 38 / 100, -32768, 32767);
        if (++delayIndex == kDelayFrames) delayIndex = 0;
      }
      const int wet = delayed;
      const int sample = constrain(dry + wet, -kLimit, kLimit);
      if (probeBlocks) {
        probePeak = max(probePeak, abs(sample));
        dryPeak = max(dryPeak, abs(dry));
        wetPeak = max(wetPeak, abs(wet));
      }
      output[2 * frame] = sample;
      output[2 * frame + 1] = sample;
    }
    size_t written = 0;
    const esp_err_t result = i2s_channel_write(tx, output, sizeof(output), &written, 100);
    if (result != ESP_OK || written != sizeof(output)) {
      reportAudio({active.request, active.sender, 'E', 0, 0, 0});
      continue;
    }
    if (starting) reportAudio({packet.request, packet.sender, 'A', 0, 0, 0});
    if (probeBlocks > 0) {
      --probeBlocks;
      if (probeBlocks % 32 == 0) {
        reportAudio({active.request, active.sender, 'M', probePeak, dryPeak, wetPeak});
        probePeak = dryPeak = wetPeak = 0;
      }
    }
  }
}

void processAudioReports() {
  AudioReport report;
  while (xQueueReceive(audioReports, &report, 0) == pdTRUE) {
    if (report.kind == 'M') {
      if (monitoring.load() && Serial) {
        Serial.printf("AUDIO %08lx %d %d %d\n", static_cast<unsigned long>(report.request),
                      report.peak, report.dry, report.wet);
      }
    } else if (principal) {
      notify(report.kind, report.request);
    } else if (report.kind == 'A') {
      sendRadio({kMagic, 0, report.sender, report.request, Reply, 0, 0, 0});
    }
  }
}

void processRadio() {
  Packet packet;
  if (!xQueueReceive(radioQueue, &packet, 0)) return;
  if (principal) {
    if (packet.type == Presence) notify('N', packet.sender);
    if (packet.type == Reply && packet.target == nodeId) notify('A', packet.request);
    return;
  }
  if (packet.type != Play || packet.target != nodeId || !packet.request || !validNote(packet)) return;
  for (const auto& seen : duplicateRequests) {
    if (seen.sender == packet.sender && seen.request == packet.request) {
      sendRadio({kMagic, 0, packet.sender, packet.request, Reply, 0, 0, 0});
      return;
    }
  }
  duplicateRequests[duplicateIndex] = packet;
  duplicateIndex = (duplicateIndex + 1) % 12;
  queueStrike(packet);
}

void processBle() {
  Packet packet;
  if (!principal || !xQueueReceive(bleQueue, &packet, 0)) return;
  if (packet.target == 0) {
    queueStrike(packet);
  } else if (!sendRadio(packet)) {
    notify('E', packet.request);
  }
}

void processUsb() {
  for (int count = 0; count < 48 && Serial.available(); ++count) {
    const char ch = Serial.read();
    if (ch == '\r') continue;
    if (ch != '\n') {
      if (serialLength + 1 < sizeof(serialLine)) serialLine[serialLength++] = ch;
      else serialOverflow = true;
      continue;
    }
    serialLine[serialLength] = '\0';
    serialLength = 0;
    if (serialOverflow) {
      serialOverflow = false;
      Serial.println("ERR line");
      continue;
    }
    if (!strcmp(serialLine, "monitor on") || !strcmp(serialLine, "monitor off")) {
      monitoring.store(!strcmp(serialLine, "monitor on"));
      Serial.println("MONITOR OK");
    } else if (!strcmp(serialLine, "status")) {
      Serial.printf("ROLE %s %08lx RADIO %s\n", principal ? "principal" : "suiveur",
                    static_cast<unsigned long>(nodeId), radioReady ? "ok" : (radioEnabled ? "error" : "off"));
    } else if (!strcmp(serialLine, "espnow on") || !strcmp(serialLine, "espnow off")) {
      const bool requested = !strcmp(serialLine, "espnow on");
      if (settings.putBool("radio", requested) != sizeof(bool)) {
        Serial.println("ERR preferences");
        continue;
      }
      Serial.printf("SAVED ESP-NOW %s\n", requested ? "on" : "off");
      Serial.flush();
      delay(80);
      ESP.restart();
    } else if (!strcmp(serialLine, "role principal") || !strcmp(serialLine, "role suiveur")) {
      const bool requested = !strcmp(serialLine, "role principal");
      if (settings.putBool("principal", requested) != sizeof(bool)) {
        Serial.println("ERR preferences");
        continue;
      }
      Serial.printf("SAVED %s\n", requested ? "principal" : "suiveur");
      Serial.flush();
      delay(80);
      ESP.restart();
    } else {
      Serial.println("ERR command");
    }
  }
}

void setupI2S() {
  i2s_chan_config_t channel = I2S_CHANNEL_DEFAULT_CONFIG(I2S_NUM_0, I2S_ROLE_MASTER);
  channel.dma_desc_num = 4;
  channel.dma_frame_num = AMY_BLOCK_SIZE;
  channel.auto_clear_after_cb = true;
  check(i2s_new_channel(&channel, &tx, nullptr), "I2S channel");

  i2s_std_config_t config = {};
  config.clk_cfg = I2S_STD_CLK_DEFAULT_CONFIG(AMY_SAMPLE_RATE);
  config.slot_cfg = I2S_STD_PHILIPS_SLOT_DEFAULT_CONFIG(I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_STEREO);
  config.gpio_cfg.mclk = I2S_GPIO_UNUSED;
  config.gpio_cfg.bclk = GPIO_NUM_3;
  config.gpio_cfg.ws = GPIO_NUM_4;
  config.gpio_cfg.dout = GPIO_NUM_5;
  config.gpio_cfg.din = I2S_GPIO_UNUSED;
  check(i2s_channel_init_std_mode(tx, &config), "I2S configuration");
  check(i2s_channel_enable(tx), "I2S start");
}


void setup() {
  Serial.begin(115200);
  Serial.setTxTimeoutMs(1);
  check(settings.begin("ohm-carillon", false) ? ESP_OK : ESP_FAIL, "preferences");
  principal = settings.getBool("principal", true);
  uint8_t mac[6];
  check(esp_read_mac(mac, ESP_MAC_WIFI_STA), "MAC");
  nodeId = readUint32(mac + 2);
  if (nodeId == 0) nodeId = 1;
  bleQueue = xQueueCreate(12, sizeof(Packet));
  radioQueue = xQueueCreate(24, sizeof(Packet));
  check(bleQueue && radioQueue ? ESP_OK : ESP_ERR_NO_MEM, "command queues");


  amy_config_t config = amy_default_config();
  config.audio = AMY_AUDIO_IS_NONE;
  config.midi = AMY_MIDI_IS_NONE;
  config.features = {};
  config.platform = {};
  config.max_oscs = 12;
  config.max_buses = 1;
  config.max_synths = 4;
  config.max_voices = 4;
  config.max_memory_patches = 4;
  config.max_sequencer_tags = 8;
  config.ks_oscs = 0;
  amy_start(config);
  setupI2S();
  audioQueue = xQueueCreate(4, sizeof(Packet));
  audioReports = xQueueCreate(16, sizeof(AudioReport));
  check(audioQueue && audioReports ? ESP_OK : ESP_ERR_NO_MEM, "audio queues");

  if (principal) setupBLE();
  radioEnabled = !principal || settings.getBool("radio", false);
  if (radioEnabled) setupRadio();
  check(xTaskCreate(runAudio, "ohm-audio", 5120, nullptr, 3, nullptr) == pdPASS ? ESP_OK : ESP_ERR_NO_MEM, "audio task");
  Serial.printf("CARILLON %s %08lx\n", principal ? "principal" : "suiveur",
                static_cast<unsigned long>(nodeId));
}

void loop() {
  processUsb();
  processBle();
  processRadio();
  processAudioReports();
  const uint32_t now = millis();
  if (now - lastPresence >= 2000) {
    lastPresence = now;
    if (principal) {
      if (!bleConnected.load() && !BLEDevice::getAdvertising()->isAdvertising()) BLEDevice::startAdvertising();
      notify('P', nodeId);
    }
    else sendRadio({kMagic, 0, 0, 0, Presence, 0, 0, 0});
  }

  delay(1);
}



