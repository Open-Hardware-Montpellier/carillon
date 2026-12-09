# OHM · Carillon

Un carillon réparti entre les appareils autour de la table. Le régisseur choisit la gamme, la progression, le tempo et l’écho. Chaque instrument joue sa note sur son propre haut-parleur.

[Ouvrir la page du carillon](https://open-hardware-montpellier.github.io/carillon/)

## Essayer avec un PC et un téléphone

1. Sur le PC, ouvrez la page et cliquez sur **Faire jouer cet appareil**.
2. Cliquez sur **Inviter un téléphone**, puis scannez le QR code. Sur le téléphone, touchez **Activer le son et rejoindre**.
3. Quand la régie affiche **2 prêts**, cliquez sur **Lancer le carillon**. Les deux appareils ont besoin d’un accès à Internet pour ouvrir la page et utiliser la signalisation PeerJS.
4. Si vous avez le boîtier, ouvrez la régie dans Chrome ou Edge, puis cliquez sur **Connecter le XIAO** et sélectionnez **OHM Carillon**.

Le PC et les téléphones synthétisent leurs notes dans le navigateur. Le XIAO les synthétise avec AMY et transmet le signal au MAX98357A en I²S. Les invités reçoivent une commande de jeu et renvoient un accusé. La régie assigne actuellement les notes une par une aux instruments prêts.

## Liaisons entre appareils

~~~mermaid
flowchart LR
  R["Régisseur · navigateur sur PC ou Android"]
  T["Téléphone invité · son et écran"]
  P["XIAO Principal · AMY et ampli I²S"]
  S["XIAO Suiveur · à vérifier avec une seconde carte"]
  R <-->|"PeerJS · commandes et présence"| T
  R <-->|"BLE GATT · commandes et accusés"| P
  P -. "ESP-NOW · prévu pour les suiveurs" .-> S
~~~

La régie peut aussi jouer comme instrument. Le rôle Principal ou Suiveur se lit et s’enregistre par USB dans **Flasher ou configurer un XIAO par USB**.

## Câbler le prototype

| XIAO ESP32‑C3 | MAX98357A |
| --- | --- |
| D1 / GPIO 3 | BCLK |
| D2 / GPIO 4 | LRC / LRCLK |
| D3 / GPIO 5 | DIN |
| GND commun | GND |

Branchez le haut-parleur entre SPK+ et SPK−. Le prototype utilise une LiPo 1S compatible avec le chargeur intégré du XIAO. Son positif va à BAT+ et alimente aussi VIN de l’ampli à travers l’interrupteur. Le négatif est commun à BAT− et à GND. L’anneau WS2812 reste à intégrer.

## Flasher depuis le navigateur

Sur le PC, ouvrez [Carillon](https://ohm.libre.ovh/carillon/) dans Chrome ou Edge. Branchez le XIAO ESP32‑C3 avec un câble USB de données, coupez l’ampli, puis ouvrez **Flasher ou configurer un XIAO par USB** et cliquez sur **Flasher le XIAO**. Lors d’une mise à jour, laissez l’effacement complet décoché pour conserver le rôle du boîtier.

## Compiler le firmware

Le prototype a été compilé avec le core Arduino ESP32 **3.3.12** et [AMY au commit 9c739c7](https://github.com/shorepine/amy/tree/9c739c701c5406078df08e7e69264a2b08bf112d). Dans une copie locale d’AMY, réglez **DELTA_BLOCK_SIZE** sur **256** dans **src/amy.c**. Cela réduit la mémoire réservée aux événements sur le C3.

~~~sh
arduino-cli compile --fqbn esp32:esp32:XIAO_ESP32C3:PartitionScheme=no_ota --library ./amy ./firmware/CarillonOHM
~~~

La commande suppose que la copie d’AMY est dans **./amy**. Le sketch inclut sa table de partitions avec une seule partition d’application. Le port USB de téléversement dépend de votre poste.

## État du prototype

- La sortie audio du XIAO a été testée sur le montage, avec son contrôle BLE et ses accusés.
- La connexion à la régie avec un vrai téléphone invité a été testée.
- Le rôle Suiveur démarre, mais l’échange ESP‑NOW entre deux cartes reste à valider. Sur le Principal, cette liaison est désactivée par défaut.
- Le jeu par phrases préchargées, la lumière des boîtiers et la détection sans contact restent à intégrer.

## Licence

Le code du projet est sous [licence MIT](LICENSE). Les licences des bibliothèques Web [PeerJS](docs/licenses/PeerJS.txt) et [QRCode.js](docs/licenses/QRCode.js.txt) sont incluses. [AMY](https://github.com/shorepine/amy) est une dépendance séparée sous licence MIT.

**Réalisé avec GPT-6.2 Sol Minimal**
