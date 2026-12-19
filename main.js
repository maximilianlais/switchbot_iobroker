'use strict';

const utils = require('@iobroker/adapter-core');
const { SwitchBotClient, channelsForType } = require('./lib/switchbot');

class SwitchBotEnergy extends utils.Adapter {
    constructor(options = {}) {
        super({ ...options, name: 'switchbot-energy' });
        this.stopping = false;
        this.timer = undefined;
        this.on('ready', this.onReady.bind(this));
        this.on('unload', this.onUnload.bind(this));
    }

    async onReady() {
        await this.setStateAsync('info.connection', false, true);
        const token = String(this.config.token || '').trim();
        const secret = String(this.config.secret || '').trim();
        if (!token || !secret) {
            this.log.warn('Configure the SwitchBot API token and secret.');
            return;
        }
        const interval = Number(this.config.interval);
        this.interval = Number.isFinite(interval) && interval >= 60 && interval <= 86400
            ? interval * 1000 : 300000;
        this.client = new SwitchBotClient(token, secret);
        await this.poll();
    }

    async poll() {
        let connected = true;
        try {
            const devices = await this.client.devices();
            for (const device of devices) {
                if (this.stopping) return;
                const channels = channelsForType(device.deviceType);
                if (!channels.length) continue;
                if (typeof device.deviceId !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(device.deviceId)) {
                    this.log.warn('Skipping a SwitchBot device with an invalid device ID.');
                    connected = false;
                    continue;
                }
                try {
                    const status = await this.client.status(device.deviceId);
                    if (this.stopping) return;
                    await this.updateDevice(device, channels, status);
                } catch (error) {
                    connected = false;
                    this.log.warn(`Could not update device ${device.deviceId}: ${error.message}`);
                }
            }
        } catch (error) {
            connected = false;
            this.log.warn(`SwitchBot polling failed: ${error.message}`);
        }
        if (!this.stopping) {
            await this.setStateAsync('info.connection', connected, true);
            this.timer = this.setTimeout(() => {
                this.poll().catch(error => this.log.error(`Polling failed: ${error.message}`));
            }, this.interval);
        }
    }

    async updateDevice(device, channels, status) {
        if (status.online === false || status.onlineStatus === 'offline') {
            throw new Error('device is offline');
        }
        const deviceId = `devices.${device.deviceId}`;
        await this.setObjectNotExistsAsync('devices', {
            type: 'channel',
            common: { name: 'SwitchBot devices' },
            native: {},
        });
        await this.setObjectNotExistsAsync(deviceId, {
            type: 'device',
            common: { name: device.deviceName || device.deviceId },
            native: { deviceType: device.deviceType },
        });
        let missing = false;
        for (const channel of channels) {
            const prefix = channel.id ? `${deviceId}.${channel.id}` : deviceId;
            if (channel.id) {
                await this.setObjectNotExistsAsync(prefix, {
                    type: 'channel',
                    common: { name: channel.id },
                    native: {},
                });
            }
            for (const [id, source, unit, role, divisor] of [
                ['power', channel.power, 'W', 'value.power', 1],
                ['energyToday', channel.energy, 'kWh', 'value.power.consumption', 60000],
            ]) {
                await this.setObjectNotExistsAsync(`${prefix}.${id}`, {
                    type: 'state',
                    common: { name: id === 'power' ? 'Power' : 'Energy today', type: 'number', role, unit, read: true, write: false },
                    native: {},
                });
                const value = status[source];
                if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
                    await this.setStateAsync(`${prefix}.${id}`, value / divisor, true);
                } else {
                    missing = true;
                }
            }
        }
        if (missing) {
            throw new Error('device status does not contain all expected measurements');
        }
    }

    onUnload(callback) {
        this.stopping = true;
        if (this.timer) this.clearTimeout(this.timer);
        callback();
    }
}

if (require.main !== module) {
    module.exports = options => new SwitchBotEnergy(options);
} else {
    new SwitchBotEnergy();
}
