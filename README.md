# SwitchBot-Energieadapter für ioBroker

Der Adapter ruft Leistung und Tagesverbrauch unterstützter SwitchBot-Geräte regelmäßig über die offizielle Cloud-API ab. Die Geräte werden automatisch im SwitchBot-Konto erkannt.

## Voraussetzungen

- Node.js ab Version 18, js-controller ab Version 5 und die ioBroker-Administrationsoberfläche ab Version 6.
- Ein SwitchBot-Konto mit unterstützten Geräten und aktivierter Cloud-Verbindung.
- Ein persönlicher API-Token und API-Schlüssel aus der SwitchBot-App. Tippe in der App unter **Profil → Einstellungen → App-Version** wiederholt auf die Versionsnummer. Anschließend kannst du unter **Entwickleroptionen** den Token und den Schlüssel anzeigen lassen. Siehe auch die [Anleitung von SwitchBot](https://github.com/OpenWonderLabs/SwitchBotAPI#open-token-and-secret-key).

## Installation

```sh
iobroker url https://github.com/maximilianlais/switchbot_iobroker switchbot-energy
```

Trage in den Instanzeinstellungen den Token, den API-Schlüssel und das Abfrageintervall ein. Standardmäßig fragt der Adapter alle 300 Sekunden ab; einstellbar sind 60 bis 86.400 Sekunden. Token und Schlüssel werden verschlüsselt und vor dem Zugriff anderer Adapter geschützt gespeichert.

Auf der zweiten Einstellungsseite **Geräte / Devices** zeigt **Geräte laden** die im Konto erkannten Geräte und ihre verfügbaren Datenpunkte. Der Adapter muss dazu laufen und die Zugangsdaten müssen bereits gespeichert sein. Nicht unterstützte Geräte erscheinen ohne aktivierbare Datenpunkte. Jeder unterstützte Datenpunkt ist standardmäßig aktiv und kann einzeln deaktiviert werden. Nach dem Speichern und Neustart des Adapters werden deaktivierte Datenpunkte einschließlich ihres aktuellen Wertes gelöscht und nicht mehr aktualisiert; bei erneuter Aktivierung werden sie wieder angelegt. Aufzeichnungen in einem Verlaufsadapter bleiben davon unberührt. Neue Geräte erscheinen nach erneutem Laden; bisherige Einstellungen und noch nicht gespeicherte Änderungen bleiben dabei erhalten.

## Datenpunkte

Die Messwerte findest du unter `switchbot-energy.<Instanz>.devices.<Geräte-ID>`:

| Datenpunkt | Bedeutung |
| --- | --- |
| `power` | Aktuelle Leistung in W |
| `energyToday` | Energieverbrauch des aktuellen Tages in kWh |
| `switch` | Plug ein-/ausschalten (`true` = ein, `false` = aus) |

Beim **Relay Switch 2PM** gibt es die Messwerte für beide Kanäle unter `switch1` und `switch2`. `info.connection` ist nur dann wahr, wenn der Adapter die Geräteliste und alle unterstützten Geräte im letzten Abfragezyklus erfolgreich erreicht hat. Bei einem Fehler setzt der Adapter vorhandene Werte nicht auf null; sie können daher veraltet sein. Nicht mehr im Konto vorhandene Geräte werden nicht automatisch gelöscht.

Schaltbare Datenpunkte werden für **Plug Mini (EU/IT/US/JP)** und **Outdoor Plug (EU)** angelegt und über die SwitchBot-Cloud-API gesteuert. Die US-/JP-Plugs liefern weiterhin keine Messwerte, da ihre Verbrauchsfelder anders definiert sind. Messwerte werden für **Plug Mini (EU)**, **Plug Mini (IT)**, **Outdoor Plug (EU)**, **Relay Switch 1PM** und **Relay Switch 2PM** unterstützt. Bei diesen Modellen gibt SwitchBot den Tagesverbrauch im API-Feld `usedElectricity` in Wattminuten an. Der Adapter rechnet den Wert für die Anzeige in kWh um, indem er ihn durch 60.000 teilt. Andere Modelle werden ignoriert.

Weitere statusfähige SwitchBot-Geräte werden über die Statusfelder der offiziellen API unterstützt. Dazu gehören unter anderem Meter, Hub 2, Curtain und Blind Tilt sowie Geräte mit Schalt-, Positions-, Helligkeits-, Temperatur-, Feuchte-, Batterie-, CO2- oder Luftqualitätswerten. Die verfügbaren Datenpunkte werden beim Laden der Geräteliste aus den tatsächlichen Feldern des Gerätestatus angelegt. Virtuelle Infrarot-Fernbedienungen werden nicht abgefragt. Unterstützte Schalt-, Verriegelungs-, Positions- und Bot-Druckbefehle werden als beschreibbare Datenpunkte bereitgestellt.

Die API stellt den Verbrauch des aktuellen Tages bereit, dokumentiert aber keinen Endpunkt für frühere Verbrauchswerte. Ein ioBroker-Verlaufsadapter kann die Werte ab seiner Installation aufzeichnen. Frühere Verbrauchsdaten lassen sich damit nicht nachträglich abrufen.

Pro Abfragezyklus sendet der Adapter eine Anfrage für die Geräteliste und je eine weitere für jedes unterstützte Gerät. Auch das Laden der Geräteliste in den Einstellungen und Schaltbefehle benötigen API-Anfragen. SwitchBot begrenzt die Nutzung auf 10.000 API-Anfragen pro Tag und Konto; auch andere Anwendungen verwenden dieses gemeinsame Kontingent. Erhöhe bei vielen Geräten das Abfrageintervall, um das Limit einzuhalten.

Weitere Informationen zu den Messwerten findest du in der [SwitchBot-API-Dokumentation zum Plug Mini (EU)](https://github.com/OpenWonderLabs/SwitchBotAPI/blob/main/devices/plugs-switches/plug-mini-eu.md).
