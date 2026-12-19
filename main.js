'use strict';

const utils = require('@iobroker/adapter-core');
const { SwitchBotClient, channelsForType, isPlugType } = require('./lib/switchbot');

class SwitchBotEnergy extends utils.Adapter {
    constructor(options = {}) {
        super({ ...options, name: 'switchbot-energy' });
        this.stopping = false;
        this.timer = undefined;
        this.on('ready', this.onReady.bind(this));
        this.on('unload', this.onUnload.bind(this));
        this.on('stateChange', this.onStateChange.bind(this));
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
        this.commandDevices = new Set();
        this.subscribeStates('devices.*.switch');
        await this.poll();
    }

    async poll() {
        let connected = true;
        try {
            const devices = await this.client.devices();
            this.commandDevices = new Set(devices
                .filter(device => isPlugType(device.deviceType)
                    && typeof device.deviceId === 'string'
                    && /^[a-zA-Z0-9_-]+$/.test(device.deviceId))
                .map(device => device.deviceId));
            for (const device of devices) {
                if (this.stopping) return;
                const channels = channelsForType(device.deviceType);
                const hasSwitch = isPlugType(device.deviceType);
                if (!channels.length && !hasSwitch) continue;
                if (typeof device.deviceId !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(device.deviceId)) {
                    this.log.warn('Skipping a SwitchBot device with an invalid device ID.');
                    connected = false;
                    continue;
                }
                try {
                    const status = await this.client.status(device.deviceId);
                    if (this.stopping) return;
                    await this.updateDevice(device, channels, status, hasSwitch);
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

    async updateDevice(device, channels, status, hasSwitch) {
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
        let missingMeasurements = false;
        let missingSwitchStatus = false;
        if (hasSwitch) {
            await this.setObjectNotExistsAsync(`${deviceId}.switch`, {
                type: 'state',
                common: { name: 'Switch', type: 'boolean', role: 'switch', read: true, write: true },
                native: {},
            });
            if (status.switchStatus === 0 || status.switchStatus === 1) {
                await this.setStateAsync(`${deviceId}.switch`, status.switchStatus === 1, true);
            } else {
                missingSwitchStatus = true;
            }
        }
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
                    missingMeasurements = true;
                }
            }
        }
        if (missingMeasurements) {
            throw new Error('device status does not contain all expected measurements');
        }
        if (missingSwitchStatus) throw new Error('device status does not contain a valid switch status');
    }

    async onStateChange(id, state) {
        if (!state || state.ack || typeof state.val !== 'boolean') return;
        const match = /^devices\.([a-zA-Z0-9_-]+)\.switch$/.exec(id);
        if (!match || !this.commandDevices?.has(match[1])) return;
        try {
            await this.client.command(match[1], state.val ? 'turnOn' : 'turnOff');
            await this.setStateAsync(id, state.val, true);
        } catch (error) {
            this.log.warn(`Could not control device ${match[1]}: ${error.message}`);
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
