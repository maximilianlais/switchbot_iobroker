# SwitchBot Energy für ioBroker

Der Adapter liest Leistung und Tagesverbrauch unterstützter SwitchBot-Geräte über die offizielle Cloud-API aus. Die Geräte werden automatisch im SwitchBot-Konto gefunden.

## Voraussetzungen und Installation

- Node.js ab 18, js-controller ab 5 und Admin ab 6.
- Ein SwitchBot-Konto mit unterstützten Geräten und aktivierter Cloud-Verbindung.
- Persönlicher API-Token und Secret aus der SwitchBot-App. In der App unter **Profil → Einstellungen → App-Version** wiederholt auf die Version tippen und anschließend unter **Entwickleroptionen** Token und Secret anzeigen. Siehe auch die [SwitchBot-Anleitung](https://github.com/OpenWonderLabs/SwitchBotAPI#open-token-and-secret-key).

Über die ioBroker-Konsole installieren:

```sh
iobroker url https://github.com/maximilianlais/switchbot_iobroker switchbot-energy
```

In den Instanzeinstellungen Token, Secret und das Abfrageintervall eintragen. Das Intervall beträgt standardmäßig 300 Sekunden und kann zwischen 60 und 86400 Sekunden eingestellt werden. Token und Secret werden als geschützte, verschlüsselte Instanzkonfiguration gespeichert.

## Datenpunkte

Unter `switchbot-energy.<Instanz>.devices.<Geräte-ID>`:

| Datenpunkt | Bedeutung |
| --- | --- |
| `power` | Aktuelle Leistung in W |
| `energyToday` | Tagesverbrauch in kWh |

Beim Relay Switch 2PM liegen die Datenpunkte jeweils unter `switch1` und `switch2`. `info.connection` ist nur dann wahr, wenn die Geräteliste und alle unterstützten Geräte im letzten Zyklus erfolgreich abgefragt wurden. Werte werden bei Fehlern nicht auf null gesetzt: Bereits vorhandene Werte können daher veraltet sein. Nicht mehr vorhandene Geräte werden nicht automatisch gelöscht.

Unterstützt werden Plug Mini (EU), Plug Mini (IT), Outdoor Plug (EU), Relay Switch 1PM und Relay Switch 2PM. Für diese Geräte dokumentiert SwitchBot `usedElectricity` als Wattminuten; zur Umrechnung in kWh wird durch 60.000 geteilt. Andere Modelle werden ignoriert. Insbesondere werden die anders dokumentierten Felder der Plug Mini (US/JP) nicht als kWh interpretiert.

Die API liefert den Tageswert, aber keinen dokumentierten Endpunkt für ältere Verbrauchsverläufe. Ein ioBroker-History-Adapter kann die ab Installation erfassten Werte aufzeichnen; frühere Werte lassen sich damit nicht nachträglich abrufen.

Pro Zyklus wird eine Anfrage für die Geräteliste und eine pro unterstütztem Gerät gesendet. SwitchBot dokumentiert ein Limit von 10.000 API-Anfragen pro Tag und Konto; weitere Anwendungen teilen sich dieses Limit. Bei vielen Geräten das Intervall entsprechend erhöhen.

Details zu den Messwerten: [SwitchBot API – Plug Mini EU](https://github.com/OpenWonderLabs/SwitchBotAPI/blob/main/devices/plugs-switches/plug-mini-eu.md).
