'use strict';
const byId = id => document.getElementById(id);
const serviceId = '931c0ab0-8303-460e-9f1d-023576c8cf31';
const controlId = '931c0ab1-8303-460e-9f1d-023576c8cf31';
const statusId = '931c0ab2-8303-460e-9f1d-023576c8cf31';
const director = new URL(location.href).searchParams.get('invite');
const heartbeat = 2000;
const expiry = 6500;
const decoder = new TextDecoder();
const encoder = new TextEncoder();
const peerOptions = { secure: true };
const names = ['Do','Do♯','Ré','Ré♯','Mi','Fa','Fa♯','Sol','Sol♯','La','La♯','Si'];
const ratios = [1, 2.76, 5.4];
const gains = [0.72, 0.19, 0.09];
const decay = [1.25, 0.62, 0.28];
const color = midi => 'hsl(' + (((midi - 48) * 29 + 30) % 360) + ' 84% 65%)';
const label = midi => names[midi % 12] + (Math.floor(midi / 12) - 1);
const hex = number => number.toString(16).padStart(8, '0');

function validStrike(note) {
  return Number.isInteger(note.id) && note.id > 0 && note.id <= 0xffffffff &&
    Number.isInteger(note.midi) && note.midi >= 48 && note.midi <= 84 &&
    Number.isInteger(note.volume) && note.volume >= 0 && note.volume <= 100 &&
    Number.isInteger(note.echo) && note.echo >= 0 && note.echo <= 100;
}

const harmonies = {
  major: [[0, 4, 7, 12]],
  minor: [[0, 3, 7, 12]],
  maj7: [[0, 4, 7, 11, 12]],
  min7: [[0, 3, 7, 10, 12]],
  sus2: [[0, 2, 7, 12]],
  majorScale: [[0, 2, 4, 5, 7, 9, 11, 12]],
  dorian: [[0, 2, 3, 5, 7, 9, 10, 12]],
  phrygian: [[0, 1, 3, 5, 7, 8, 10, 12]],
  lydian: [[0, 2, 4, 6, 7, 9, 11, 12]],
  mixolydian: [[0, 2, 4, 5, 7, 9, 10, 12]],
  minorScale: [[0, 2, 3, 5, 7, 8, 10, 12]],
  locrian: [[0, 1, 3, 5, 6, 8, 10, 12]],
  melodicMinor: [[0, 2, 3, 5, 7, 9, 11, 12]],
  dorianFlat2: [[0, 1, 3, 5, 7, 9, 10, 12]],
  lydianAugmented: [[0, 2, 4, 6, 8, 9, 11, 12]],
  lydianDominant: [[0, 2, 4, 6, 7, 9, 10, 12]],
  mixolydianFlat6: [[0, 2, 4, 5, 7, 8, 10, 12]],
  locrianNatural2: [[0, 2, 3, 5, 6, 8, 10, 12]],
  altered: [[0, 1, 3, 4, 6, 8, 10, 12]],
  harmonicMinor: [[0, 2, 3, 5, 7, 8, 11, 12]],
  phrygianDominant: [[0, 1, 4, 5, 7, 8, 10, 12]],
  harmonicMajor: [[0, 2, 4, 5, 7, 8, 11, 12]],
  doubleHarmonic: [[0, 1, 4, 5, 7, 8, 11, 12]],
  hungarianMinor: [[0, 2, 3, 6, 7, 8, 11, 12]],
  majorPenta: [[0, 2, 4, 7, 9, 12]],
  minorPenta: [[0, 3, 5, 7, 10, 12]],
  majorBlues: [[0, 2, 3, 4, 7, 9, 12]],
  minorBlues: [[0, 3, 5, 6, 7, 10, 12]],
  wholeTone: [[0, 2, 4, 6, 8, 10, 12]],
  diminishedHalfWhole: [[0, 1, 3, 4, 6, 7, 9, 10, 12]],
  diminishedWholeHalf: [[0, 2, 3, 5, 6, 8, 9, 11, 12]],
  chromatic: [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]],
  pop: [[0, 4, 7, 12], [7, 11, 14, 19], [9, 12, 16, 21], [5, 9, 12, 17]],
  minorCadence: [[0, 3, 7, 12], [5, 8, 12, 17], [7, 11, 14, 19], [0, 3, 7, 12]],
};

function makePhrase(tonic, harmony, motion) {
  const groups = harmonies[harmony];
  const highest = Math.max(...groups.flat());
  const base = tonic + highest > 84 ? tonic - 12 : tonic;
  return groups.map(intervals => {
    const notes = intervals.map(interval => base + interval);
    switch (motion) {
      case 'down': return notes.reverse();
      case 'return': return notes.concat(notes.slice(1, -1).reverse());
      case 'shuffle':
        for (let index = notes.length - 1; index > 0; index--) {
          const swap = Math.floor(Math.random() * (index + 1));
          [notes[index], notes[swap]] = [notes[swap], notes[index]];
        }
        return notes;
      default: return notes;
    }
  });
}

function playBell(audio, note) {
  const now = audio.currentTime + 0.012;
  const mix = audio.createGain();
  const delay = audio.createDelay(0.5);
  const feedback = audio.createGain();
  const wet = audio.createGain();
  delay.delayTime.value = 0.285;
  feedback.gain.value = 0.38;
  wet.gain.value = note.echo / 100 * 0.38;
  mix.connect(audio.destination);
  mix.connect(delay);
  delay.connect(feedback).connect(delay);
  delay.connect(wet).connect(audio.destination);
  const hz = 440 * 2 ** ((note.midi - 69) / 12);
  ratios.forEach((ratio, index) => {
    const oscillator = audio.createOscillator();
    const envelope = audio.createGain();
    oscillator.frequency.value = hz * ratio;
    envelope.gain.setValueAtTime(0, now);
    envelope.gain.linearRampToValueAtTime(gains[index] * note.volume / 100 * 0.55, now + 0.004);
    envelope.gain.linearRampToValueAtTime(0, now + decay[index]);
    oscillator.connect(envelope).connect(mix);
    oscillator.start(now);
    oscillator.stop(now + decay[index] + 0.02);
    oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); };
  });
  setTimeout(() => { mix.disconnect(); delay.disconnect(); feedback.disconnect(); wet.disconnect(); }, 4200);
}

function makeFlash(light) {
  let animation;
  return midi => {
    light.style.background = color(midi);
    light.style.color = color(midi);
    animation?.cancel();
    animation = light.animate([{ opacity: 1 }, { opacity: .32 }], { duration: 1250 });
  };
}

function guest() {
  byId('guest').hidden = false;
  const join = byId('join');
  const status = byId('guest-status');
  const flash = makeFlash(byId('light'));
  let audio, peer, wiring, connection, retry;
  const played = new Set();

  function sendPresence() {
    if (connection?.open) connection.send({ type: 'presence', ready: audio.state === 'running' });
  }

  function connect() {
    if (!peer?.open || wiring) return;
    const link = peer.connect(director, { reliable: true });
    wiring = link;
    const deadline = setTimeout(() => {
      if (!link.open) lost();
    }, 8000);
    function lost() {
      if (wiring !== link) return;
      clearTimeout(deadline);
      wiring = undefined;
      connection = undefined;
      link.close();
      status.textContent = 'Régisseur indisponible. Reconnexion…';
      clearTimeout(retry);
      retry = setTimeout(connect, 2500);
    }
    link.on('open', () => {
      clearTimeout(deadline);
      if (wiring !== link) return;
      connection = link;
      played.clear();
      status.textContent = 'Prêt à jouer.';
      sendPresence();
    });
    link.on('data', message => {
      if (message?.type !== 'play' || !validStrike(message) || audio.state !== 'running') return;
      if (!played.has(message.id)) {
        playBell(audio, message);
        flash(message.midi);
        status.textContent = label(message.midi) + ' · ' + message.volume + ' %';
        played.add(message.id);
        if (played.size > 64) played.delete(played.values().next().value);
      }
      link.send({ type: 'ack', id: message.id });
    });
    link.on('close', lost);
    link.on('error', lost);
  }

  setInterval(sendPresence, heartbeat);
  join.onclick = async () => {
    join.disabled = true;
    try {
      audio ??= new AudioContext();
      await audio.resume();
      if (audio.state !== 'running') throw new Error('Le son est suspendu.');
      if (peer && !peer.destroyed) {
        sendPresence();
        return;
      }
      audio.onstatechange = () => {
        join.disabled = audio.state === 'running';
        sendPresence();
      };
      status.textContent = 'Connexion au régisseur…';
      peer = new Peer(peerOptions);
      peer.on('open', connect);
      peer.on('disconnected', () => {
        status.textContent = 'Signalisation interrompue.';
        if (!peer.destroyed) peer.reconnect();
      });
      peer.on('error', error => {
        status.textContent = error.message;
        if (error.type === 'peer-unavailable') {
          wiring?.close();
          wiring = undefined;
          clearTimeout(retry);
          retry = setTimeout(connect, 2500);
        } else {
          peer.destroy();
          join.disabled = false;
        }
      });
    } catch (error) {
      status.textContent = error.message;
      join.disabled = false;
    }
  };
  window.addEventListener('pagehide', () => { connection?.close(); peer?.destroy(); });
}

function host() {
  byId('host').hidden = false;
  const bleButton = byId('ble');
  const bleStatus = byId('ble-status');
  const sessionButton = byId('session');
  const localButton = byId('local-audio');
  const localFlash = makeFlash(byId('local-light'));
  let localAudio, localEnabled = false;
  const sessionStatus = byId('session-status');
  const instruments = new Map(), pending = new Map(), failed = new Set();
  let peer, device, control, timer, running = false, busy = false;
  let step = 0, lastInstrument = '', id = crypto.getRandomValues(new Uint32Array(1))[0] || 1;

  let progression;
  function refreshPhrase() {
    const groups = makePhrase(Number(byId('tonic').value), byId('harmony').value, byId('motion').value);
    progression = groups.flat();
    step = 0;
    byId('note-preview').textContent = groups.map(notes => notes.map(label).join(' → ')).join('  /  ');
  }
  for (const selector of ['tonic', 'harmony', 'motion']) byId(selector).onchange = refreshPhrase;
  refreshPhrase();

  function render() {
    const ready = [...instruments.values()].filter(item => item.ready);
    byId('count').textContent = ready.length + (ready.length === 1 ? ' prêt' : ' prêts');
    byId('instruments').replaceChildren(...Array.from(instruments.values(), instrument => {
      const item = document.createElement('li');
      item.textContent = instrument.name + (instrument.ready ? ' · prêt' : ' · son suspendu');
      return item;
    }));
  }

  function touch(key, fields) {
    if (!instruments.has(key)) failed.delete(key);
    instruments.set(key, { ...instruments.get(key), ...fields, seen: Date.now() });
    render();
  }

  function finish(request, result) {
    const strike = pending.get(request);
    if (!strike) return;
    pending.delete(request);
    clearTimeout(strike.timeout);
    if (result === 'ack') {
      const ms = Math.round(performance.now() - strike.started);
      byId('delivery').textContent = strike.source === 'local'
        ? strike.name + ' · note lancée'
        : strike.name + ' · note reçue en ' + ms + ' ms';
    } else {
      byId('delivery').textContent = strike.name + ' · ' + result;
    }
    strike.resolve(result === 'ack');
  }

  function ack(request, source) {
    if (pending.get(request)?.source === source) finish(request, 'ack');
  }

  setInterval(() => {
    const now = Date.now();
    let changed = false;
    for (const [key, instrument] of instruments) {
      if (instrument.source !== 'local' && now - instrument.seen > expiry) {
        instruments.delete(key);
        changed = true;
      }
    }
    if (changed) render();
  }, 400);

  function statusUpdate(event) {
    const data = decoder.decode(event.target.value);
    if (!/^[PNAE][0-9a-f]{8}$/i.test(data)) return;
    const number = parseInt(data.slice(1), 16);
    if (data[0] === 'P') {
      bleStatus.textContent = 'XIAO principal connecté.';
      touch('ble:0', { name: 'XIAO principal', source: 'ble', target: 0, ready: true });
    }
    if (data[0] === 'N') touch('ble:' + number, { name: 'XIAO ' + hex(number).slice(-4), source: 'ble', target: number, ready: true });
    if (data[0] === 'A') ack(number, 'ble');
    if (data[0] === 'E') finish(number, 'commande refusée par le XIAO');
  }

  function disconnectBle() {
    for (const [request, strike] of pending) if (strike.source === 'ble') finish(request, 'XIAO déconnecté');
    control = undefined;
    bleButton.textContent = 'Connecter le XIAO';
    bleStatus.textContent = 'XIAO déconnecté.';
    for (const [key, item] of instruments) if (item.source === 'ble') instruments.delete(key);
    render();
  }

  bleButton.onclick = async () => {
    if (device?.gatt.connected) {
      device.gatt.disconnect();
      return;
    }
    bleButton.disabled = true;
    try {
      device = await navigator.bluetooth.requestDevice({ filters: [{ name: 'OHM Carillon', services: [serviceId] }] });
      device.addEventListener('gattserverdisconnected', disconnectBle, { once: true });
      const link = await device.gatt.connect();
      const service = await link.getPrimaryService(serviceId);
      control = await service.getCharacteristic(controlId);
      const status = await service.getCharacteristic(statusId);
      status.addEventListener('characteristicvaluechanged', statusUpdate);
      await status.startNotifications();
      bleButton.textContent = 'Déconnecter le XIAO';
      bleStatus.textContent = 'Connecté · attente du premier signal de présence.';
    } catch (error) {
      device?.removeEventListener('gattserverdisconnected', disconnectBle);
      if (device?.gatt.connected) device.gatt.disconnect();
      disconnectBle();
      bleStatus.textContent = error.message;
    } finally { bleButton.disabled = false; }
  };
  if (!navigator.bluetooth) {
    bleButton.disabled = true;
    bleStatus.textContent = 'Pour le BLE, ouvre le régisseur dans Chrome ou Edge sur localhost ou HTTPS.';
  }

  function updateLocal() {
    const ready = localEnabled && localAudio?.state === 'running';
    localButton.textContent = ready ? 'Retirer cet appareil' : 'Faire jouer cet appareil';
    localButton.setAttribute('aria-pressed', String(Boolean(ready)));
    byId('local-light').hidden = !ready;
    if (ready) {
      touch('local', { name: 'Cet appareil', source: 'local', ready: true });
    } else {
      instruments.delete('local');
      render();
    }
  }

  localButton.onclick = async () => {
    if (localEnabled && localAudio?.state === 'running') {
      localEnabled = false;
      updateLocal();
      return;
    }
    localButton.disabled = true;
    try {
      if (!localAudio) {
        localAudio = new AudioContext();
        localAudio.onstatechange = updateLocal;
      }
      await localAudio.resume();
      if (localAudio.state !== 'running') throw new Error('Le navigateur a suspendu le son.');
      localEnabled = true;
      byId('local-status').textContent = '';
    } catch (error) {
      localEnabled = false;
      byId('local-status').textContent = error.message;
    } finally {
      updateLocal();
      localButton.disabled = false;
    }
  };

  sessionButton.onclick = () => {
    sessionButton.disabled = true;
    sessionStatus.textContent = 'Connexion à PeerJS…';
    peer = new Peer(peerOptions);
    peer.on('open', sessionId => {
      const link = new URL(location.pathname, location.origin);
      link.searchParams.set('invite', sessionId);
      const invite = byId('invite-link');
      invite.href = link.href;
      invite.textContent = link.href;
      byId('qr').replaceChildren();
      new QRCode(byId('qr'), { text: link.href, width: 144, height: 144 });
      byId('invitation').hidden = false;
      sessionStatus.textContent = 'Session ouverte. Scanne le QR avec un téléphone connecté à Internet.';
    });
    peer.on('connection', link => {
      const key = 'peer:' + link.peer;
      link.on('data', message => {
        if (message?.type === 'presence' && typeof message.ready === 'boolean') {
          touch(key, { name: 'Téléphone ' + link.peer.slice(-4), source: key, link, ready: message.ready });
        }
        if (message?.type === 'ack') ack(message.id, key);
      });
      function remove() {
        if (instruments.get(key)?.link === link) {
          instruments.delete(key);
          for (const [request, strike] of pending) if (strike.source === key) finish(request, 'invité déconnecté');
          render();
        }
      }
      link.on('close', remove);
      link.on('error', remove);
    });
    peer.on('disconnected', () => {
      sessionStatus.textContent = 'Signalisation PeerJS interrompue. Reconnexion…';
      if (!peer.destroyed) peer.reconnect();
    });
    peer.on('error', error => {
      sessionStatus.textContent = error.message;
      if (!peer.open) {
        peer.destroy();
        sessionButton.disabled = false;
        byId('invitation').hidden = true;
      }
    });
  };

  function setBusy(value) {
    busy = value;
    byId('next').disabled = value || running;
  }

  async function next() {
    if (busy) return null;
    const phrase = progression;
    const ready = [...instruments].filter(([key, item]) => item.ready && (!running || !failed.has(key)));
    if (!ready.length) {
      byId('playing').textContent = 'En attente d’un instrument prêt.';
      return null;
    }
    const current = ready.findIndex(([key]) => key === lastInstrument);
    const [key, instrument] = ready[(current + 1) % ready.length];
    const midi = phrase[step];
    id = ((id + 1) >>> 0) || 1;
    const request = id;
    const note = { type: 'play', id: request, midi, volume: Number(byId('volume').value), echo: Number(byId('echo').value) };
    const confirmation = new Promise(resolve => {
      const timeout = setTimeout(() => finish(request, 'sans réponse'), 2200);
      pending.set(request, { source: instrument.source, name: instrument.name, started: performance.now(), timeout, resolve });
    });
    byId('playing').textContent = label(midi) + ' → ' + instrument.name;
    byId('delivery').textContent = 'En attente de réponse…';
    setBusy(true);
    lastInstrument = key;
    try {
      if (instrument.source === 'ble') {
        const bytes = new DataView(new ArrayBuffer(11));
        bytes.setUint32(0, request, true);
        bytes.setUint32(4, instrument.target, true);
        bytes.setUint8(8, midi);
        bytes.setUint8(9, note.volume);
        bytes.setUint8(10, note.echo);
        const characteristic = control;
        const write = characteristic.properties.writeWithoutResponse
          ? characteristic.writeValueWithoutResponse(bytes)
          : characteristic.writeValueWithResponse(bytes);
        write.catch(error => finish(request, error.message));
      } else if (instrument.source === 'local') {
        if (localAudio.state !== 'running') throw new Error('Son local suspendu');
        playBell(localAudio, note);
        localFlash(note.midi);
        ack(request, 'local');
      } else {
        if (!instrument.link.open) throw new Error('Invité déconnecté');
        instrument.link.send(note);
      }
    } catch (error) {
      finish(request, error.message);
    }
    try {
      const confirmed = await confirmation;
      if (confirmed) {
        if (progression === phrase) {
          step = (step + 1) % phrase.length;
          if (step === 0 && byId('motion').value === 'shuffle') refreshPhrase();
        }
        failed.delete(key);
      } else if (running) {
        failed.add(key);
      }
      return confirmed;
    } finally { setBusy(false); }
  }

  const tempo = byId('tempo');
  let lastBeat = 0;
  let runId = 0;

  function stop(message) {
    running = false;
    runId++;
    clearTimeout(timer);
    timer = undefined;
    byId('auto').textContent = 'Lancer le carillon';
    byId('next').disabled = busy;
    if (message) byId('playing').textContent = message;
  }

  function schedule() {
    clearTimeout(timer);
    if (!running || busy) return;
    const period = 60000 / Number(tempo.value);
    timer = setTimeout(tick, Math.max(100, period - (performance.now() - lastBeat)));
  }

  async function tick() {
    if (!running) return;
    const run = runId;
    lastBeat = performance.now();
    const result = await next();
    if (!running || run !== runId) return;
    if (result === false && ![...instruments].some(([key, node]) => node.ready && !failed.has(key))) {
      stop('Carillon en pause après une note sans confirmation.');
      return;
    }
    schedule();
  }

  byId('next').onclick = next;
  byId('auto').onclick = () => {
    if (running) stop();
    else if (!busy) {
      running = true;
      failed.clear();
      runId++;
      byId('auto').textContent = 'Arrêter le carillon';
      byId('next').disabled = true;
      tick();
    }
  };
  tempo.oninput = () => {
    byId('tempo-value').value = tempo.value + ' BPM';
    if (running && !busy) schedule();
  };
  byId('reset').onclick = () => {
    if (busy) return;
    refreshPhrase();
    lastInstrument = '';
    byId('playing').textContent = 'Progression remise au début.';
  };
  for (const name of ['volume','echo']) byId(name).oninput = () => { byId(name + '-value').value = byId(name).value + ' %'; };

  const roleButtons = [byId('read-role'), byId('save-role')];
  async function usb(writeRole) {
    let port, reader, writer, deadline;
    const result = byId('usb-status');
    roleButtons.forEach(button => { button.disabled = true; });
    try {
      port = await navigator.serial.requestPort({ filters: [{ usbVendorId: 0x303a, usbProductId: 0x1001 }] });
      await port.open({ baudRate: 115200 });
      await port.setSignals({ dataTerminalReady: true, requestToSend: false });
      reader = port.readable.getReader();
      writer = port.writable.getWriter();
      const wanted = byId('role').value;
      await writer.write(encoder.encode(writeRole ? 'role ' + wanted + '\n' : 'status\n'));
      deadline = setTimeout(() => reader.cancel().catch(() => {}), 2500);
      let text = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) throw new Error('Le XIAO n’a pas confirmé le réglage.');
        text += new TextDecoder().decode(value);
        const match = /(?:ROLE|SAVED) (principal|suiveur)\b/.exec(text);
        if (match) {
          byId('role').value = match[1];
          result.textContent = writeRole ? 'Rôle enregistré · ' + match[1] + '. Le XIAO redémarre.' : 'Rôle actuel · ' + match[1] + '.';
          break;
        }
        if (text.includes('ERR')) throw new Error(text.trim());
      }
    } catch (error) {
      result.textContent = error.message;
    } finally {
      clearTimeout(deadline);
      writer?.releaseLock();
      reader?.releaseLock();
      if (port?.readable || port?.writable) await port.close().catch(() => {});
      roleButtons.forEach(button => { button.disabled = !navigator.serial; });
    }
  }
  byId('read-role').onclick = () => usb(false);
  byId('save-role').onclick = () => usb(true);
  if (!navigator.serial) {
    roleButtons.forEach(button => { button.disabled = true; });
    byId('usb-status').textContent = 'Ouvre le régisseur dans Chrome ou Edge sur le PC pour configurer le rôle.';
  }
}
if (director) guest();
else host();










