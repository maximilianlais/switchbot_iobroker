'use strict';

const utils = require('@iobroker/adapter-core');
const {
    SwitchBotClient,
    channelsForType,
    isPlugType,
    isRemoteType,
    isSwitchType,
    stateIdsForType,
    stateIdsForStatus,
    stateSpecForField,
    statusSwitchValue,
} = require('./lib/switchbot');

class SwitchBotEnergy extends utils.Adapter {
    constructor(options = {}) {
        super({ ...options, name: 'switchbot-energy' });
        this.stopping = false;
        this.timer = undefined;
        this.disabledStates = new Set();
        this.on('ready', this.onReady.bind(this));
        this.on('unload', this.onUnload.bind(this));
        this.on('stateChange', this.onStateChange.bind(this));
        this.on('message', this.onMessage.bind(this));
    }

    async onReady() {
        await this.setStateAsync('info.connection', false, true);
        await this.applyStateSettings();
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
        this.subscribeStates('devices.*');
        await this.poll();
    }

    async applyStateSettings() {
        this.disabledStates = new Set((Array.isArray(this.config.deviceStates) ? this.config.deviceStates : [])
            .filter(row => row && row.enabled === false && typeof row.id === 'string'
                && /^devices\.[a-zA-Z0-9_-]+\.[a-zA-Z][a-zA-Z0-9_.]*$/.test(row.id))
            .map(row => row.id));
        for (const id of this.disabledStates) {
            try {
                await this.delStateAsync(id);
                await this.delObjectAsync(id);
            } catch (error) {
                this.log.error(`Could not delete disabled state ${id}: ${error.message}`);
            }
        }
    }

    async onMessage(message) {
        if (!message || message.command !== 'listDeviceStates' || !message.callback) return;
        if (!this.client) {
            this.sendTo(message.from, message.command, { error: 'Adapter is not configured' }, message.callback);
            return;
        }
        try {
            const devices = await this.client.devices();
            const previous = Array.isArray(message.message?.deviceStates) ? message.message.deviceStates : [];
            const settings = new Map(previous.filter(row => row && typeof row.id === 'string')
                .map(row => [row.id, row.enabled !== false]));
            const rows = [];
            for (const device of devices) {
                if (typeof device.deviceId !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(device.deviceId)) continue;
                if (isRemoteType(device.deviceType)) continue;
                let ids = stateIdsForType(device.deviceType);
                try {
                    const status = await this.client.status(device.deviceId);
                    ids = [...new Set([...ids, ...stateIdsForStatus(status)])];
                } catch (error) {
                    // Keep known measurement/control states when status discovery fails.
                }
                if (device.deviceType === 'Bot') ids.push('press');
                if (!ids.length) {
                    rows.push({ name: device.deviceName || device.deviceId, deviceType: device.deviceType,
                        id: `devices.${device.deviceId}`, enabled: false, supported: false });
                    continue;
                }
                for (const suffix of ids) {
                    const id = `devices.${device.deviceId}.${suffix}`;
                    rows.push({ name: device.deviceName || device.deviceId, deviceType: device.deviceType, id,
                        enabled: settings.get(id) !== false, supported: true });
                }
            }
            const current = new Set(rows.map(row => row.id));
            for (const row of previous) {
                if (row && typeof row.id === 'string' && !current.has(row.id)) rows.push(row);
            }
            this.sendTo(message.from, message.command, { native: { deviceStates: rows } }, message.callback);
        } catch (error) {
            this.sendTo(message.from, message.command, { error: `Could not load devices: ${error.message}` }, message.callback);
        }
    }

    async poll() {
        let connected = true;
        try {
            const devices = await this.client.devices();
            this.commandDevices = new Set(devices
                .filter(device => (isPlugType(device.deviceType) || isSwitchType(device.deviceType))
                    && typeof device.deviceId === 'string'
                    && /^[a-zA-Z0-9_-]+$/.test(device.deviceId))
                .map(device => device.deviceId));
            for (const device of devices) {
                if (this.stopping) return;
                if (isRemoteType(device.deviceType)) continue;
                const channels = channelsForType(device.deviceType);
                const hasSwitch = isPlugType(device.deviceType) || isSwitchType(device.deviceType);
                if (typeof device.deviceId !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(device.deviceId)) {
                    this.log.warn('Skipping a SwitchBot device with an invalid device ID.');
                    connected = false;
                    continue;
                }
                try {
                    const status = await this.client.status(device.deviceId);
                    if (this.stopping) return;
                    if (status.switchStatus !== undefined || status.powerState !== undefined || status.powerStatus !== undefined) {
                        this.commandDevices.add(device.deviceId);
                    }
                    if (status.lockState !== undefined
                        || status.slidePosition !== undefined
                        || status.position !== undefined
                        || status.brightness !== undefined
                        || status.colorTemperature !== undefined
                        || device.deviceType === 'Bot') {
                        this.commandDevices.add(device.deviceId);
                    }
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
        if (status.online === false || status.onlineStatus === 'offline') {
            await this.setObjectNotExistsAsync(`${deviceId}.online`, {
                type: 'state',
                common: { name: 'Online', type: 'boolean', role: 'indicator.connected', read: true, write: false },
                native: {},
            });
            await this.setStateAsync(`${deviceId}.online`, false, true);
            throw new Error('device is offline');
        }
        if (status.online !== undefined || status.onlineStatus !== undefined) {
            await this.setObjectNotExistsAsync(`${deviceId}.online`, {
                type: 'state',
                common: { name: 'Online', type: 'boolean', role: 'indicator.connected', read: true, write: false },
                native: {},
            });
            await this.setStateAsync(`${deviceId}.online`, true, true);
        }
        let missingMeasurements = false;
        let missingSwitchStatus = false;
        const switchField = ['switchStatus', 'powerState', 'powerStatus']
            .find(field => status[field] !== undefined);
        if (hasSwitch && switchField && !this.disabledStates.has(`${deviceId}.switch`)) {
            await this.setObjectNotExistsAsync(`${deviceId}.switch`, {
                type: 'state',
                common: { name: 'Switch', type: 'boolean', role: 'switch', read: true, write: true },
                native: {},
            });
            const switchValue = statusSwitchValue(switchField, status[switchField]);
            if (typeof switchValue === 'boolean') {
                await this.setStateAsync(`${deviceId}.switch`, switchValue, true);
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
                if (this.disabledStates.has(`${prefix}.${id}`)) continue;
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
        for (const field of stateIdsForStatus(status)) {
            const channelPowerFields = new Set(channels.map(channel => channel.power));
            const channelEnergyFields = new Set(channels.map(channel => channel.energy));
            if (field === 'switch') continue;
            if (field === 'power' && channelPowerFields.has('power')) continue;
            if (field === 'usedElectricity' && channelEnergyFields.has('usedElectricity')) continue;
            const sourceField = field === 'lock' ? 'lockState' : field;
            const spec = stateSpecForField(field, status[sourceField]);
            if (!spec || this.disabledStates.has(`${deviceId}.${spec.id}`)) continue;
            await this.setObjectNotExistsAsync(`${deviceId}.${spec.id}`, {
                type: 'state',
                common: {
                    name: spec.name,
                    type: spec.type,
                    role: spec.role,
                    unit: spec.unit,
                    read: true,
                    write: spec.write,
                },
                native: {},
            });
            let value = status[sourceField];
            if (field === 'lock') {
                value = typeof value === 'string'
                    ? ['locked', 'locking'].includes(value.toLowerCase())
                    : typeof value === 'number' ? value === 1 : value;
            }
            if (spec.type === 'number' || spec.type === 'boolean') {
                if (typeof value === 'number' || typeof value === 'boolean') {
                    const output = field === 'usedElectricity' ? value / 60000 : value;
                    await this.setStateAsync(`${deviceId}.${spec.id}`, output, true);
                }
            } else if (typeof value === 'string') {
                await this.setStateAsync(`${deviceId}.${spec.id}`, value, true);
            }
        }
        if (device.deviceType === 'Bot' && !this.disabledStates.has(`${deviceId}.press`)) {
            await this.setObjectNotExistsAsync(`${deviceId}.press`, {
                type: 'state',
                common: { name: 'Press', type: 'boolean', role: 'button', read: false, write: true },
                native: {},
            });
        }
        if (missingMeasurements) {
            throw new Error('device status does not contain all expected measurements');
        }
        if (missingSwitchStatus) throw new Error('device status does not contain a valid switch status');
    }

    async onStateChange(id, state) {
        if (!state || state.ack) return;
        const prefix = `${this.namespace}.`;
        const relativeId = id.startsWith(prefix) ? id.slice(prefix.length) : id;
        if (this.disabledStates.has(relativeId)) return;
        const switchMatch = /^devices\.([a-zA-Z0-9_-]+)\.switch$/.exec(relativeId);
        if (switchMatch && typeof state.val === 'boolean' && this.commandDevices?.has(switchMatch[1])) {
            try {
                await this.client.command(switchMatch[1], state.val ? 'turnOn' : 'turnOff');
                await this.setStateAsync(relativeId, state.val, true);
            } catch (error) {
                this.log.warn(`Could not control device ${switchMatch[1]}: ${error.message}`);
            }
            return;
        }
        const lockMatch = /^devices\.([a-zA-Z0-9_-]+)\.lock$/.exec(relativeId);
        if (lockMatch && typeof state.val === 'boolean' && this.commandDevices?.has(lockMatch[1])) {
            try {
                await this.client.command(lockMatch[1], state.val ? 'lock' : 'unlock');
                await this.setStateAsync(relativeId, state.val, true);
            } catch (error) {
                this.log.warn(`Could not control device ${lockMatch[1]}: ${error.message}`);
            }
            return;
        }
        const pressMatch = /^devices\.([a-zA-Z0-9_-]+)\.press$/.exec(relativeId);
        if (pressMatch && state.val === true && this.commandDevices?.has(pressMatch[1])) {
            try {
                await this.client.command(pressMatch[1], 'press');
                await this.setStateAsync(relativeId, false, true);
            } catch (error) {
                this.log.warn(`Could not control device ${pressMatch[1]}: ${error.message}`);
            }
            return;
        }
        const positionMatch = /^devices\.([a-zA-Z0-9_-]+)\.(?:slidePosition|position|brightness|colorTemperature)$/.exec(relativeId);
        if (positionMatch && typeof state.val === 'number' && this.commandDevices?.has(positionMatch[1])) {
            const field = relativeId.slice(relativeId.lastIndexOf('.') + 1);
            const commands = {
                slidePosition: 'setPosition',
                position: 'setPosition',
                brightness: 'setBrightness',
                colorTemperature: 'setColorTemperature',
            };
            try {
                await this.client.command(positionMatch[1], commands[field], String(state.val));
                await this.setStateAsync(relativeId, state.val, true);
            } catch (error) {
                this.log.warn(`Could not control device ${positionMatch[1]}: ${error.message}`);
            }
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
