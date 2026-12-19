'use strict';

const crypto = require('node:crypto');

const API_URL = 'https://api.switch-bot.com/v1.1';
const SINGLE_CHANNEL_TYPES = new Set([
    'Plug Mini (EU)',
    'Plug Mini (IT)',
    'Outdoor Plug (EU)',
    'Relay Switch 1PM',
]);
const PLUG_TYPES = new Set([
    'Plug Mini (EU)',
    'Plug Mini (IT)',
    'Plug Mini (US)',
    'Plug Mini (JP)',
    'Outdoor Plug (EU)',
]);
const SWITCH_STATUS_TYPES = new Set([
    'Plug',
    'Plug Mini (EU)',
    'Plug Mini (IT)',
    'Plug Mini (US)',
    'Plug Mini (JP)',
    'Outdoor Plug (EU)',
    'Relay Switch 1',
    'Relay Switch 1PM',
    'Strip Light',
    'Strip Light 3',
    'Ceiling Light',
    'Ceiling Light Pro',
    'Color Bulb',
    'Floor Lamp',
    'Candle Warmer Lamp',
    'RGBIC Neon Rope Light',
    'RGBIC Neon Wire Rope Light',
    'RGBICWW Floor Lamp',
    'RGBICWW Strip Light',
    'RGBICWW Light Bars',
    'Permanent Outdoor Lights',
]);
const REMOTE_TYPES = new Set([
    'Remote',
    'Virtual infrared remote devices',
]);

const EXCLUDED_STATUS_FIELDS = new Set([
    'deviceId',
    'deviceName',
    'deviceType',
    'hubDeviceId',
    'online',
    'onlineStatus',
    'switch1Power',
    'switch1UsedElectricity',
    'switch2Power',
    'switch2UsedElectricity',
]);

const STATE_NAMES = {
    temperature: ['Temperature', '°C', 'value.temperature'],
    humidity: ['Humidity', '%', 'value.humidity'],
    battery: ['Battery', '%', 'value.battery'],
    power: ['Power', 'W', 'value.power'],
    voltage: ['Voltage', 'V', 'value.voltage'],
    current: ['Current', 'A', 'value.current'],
    electricCurrent: ['Electric current', 'A', 'value.current'],
    usedElectricity: ['Energy today', 'kWh', 'value.power.consumption'],
    lightLevel: ['Light level', '', 'value'],
    co2: ['CO2', 'ppm', 'value.ppm'],
    CO2: ['CO2', 'ppm', 'value.ppm'],
    pm25: ['PM2.5', 'µg/m³', 'value'],
    PM25: ['PM2.5', 'µg/m³', 'value'],
    slidePosition: ['Position', '%', 'level'],
    position: ['Position', '%', 'level'],
    brightness: ['Brightness', '%', 'level.brightness'],
    colorTemperature: ['Color temperature', 'K', 'level.color.temperature'],
    waterLevel: ['Water level', '%', 'value'],
    waterTankLevel: ['Water tank level', '%', 'value'],
    scale: ['Temperature scale', '', 'value'],
    version: ['Firmware version', '', 'text'],
};

function isRemoteType(type) {
    return REMOTE_TYPES.has(type);
}

function isPlugType(type) {
    return PLUG_TYPES.has(type);
}

function channelsForType(type) {
    if (SINGLE_CHANNEL_TYPES.has(type)) {
        return [{ id: '', power: 'power', energy: 'usedElectricity' }];
    }
    if (type === 'Relay Switch 2PM') {
        return [1, 2].map(number => ({
            id: `switch${number}`,
            power: `switch${number}Power`,
            energy: `switch${number}UsedElectricity`,
        }));
    }
    return [];
}

function stateIdsForType(type) {
    const ids = isPlugType(type) ? ['switch'] : [];
    for (const channel of channelsForType(type)) {
        const prefix = channel.id ? `${channel.id}.` : '';
        ids.push(`${prefix}power`, `${prefix}energyToday`);
    }
    return ids;
}

function stateIdsForStatus(status) {
    if (!status || typeof status !== 'object' || Array.isArray(status)) return [];
    const ids = [];
    for (const [field, value] of Object.entries(status)) {
        if (EXCLUDED_STATUS_FIELDS.has(field)) continue;
        if (field === 'switchStatus' || field === 'powerState' || field === 'powerStatus') {
            if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'string') ids.push('switch');
            continue;
        }
        if (field === 'lockState') {
            ids.push('lock');
            continue;
        }
        if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') {
            ids.push(field);
        }
    }
    return [...new Set(ids)];
}

function stateSpecForField(field, value) {
    if (field === 'switchStatus' || field === 'powerState' || field === 'powerStatus') {
        return { id: 'switch', name: 'Switch', type: 'boolean', role: 'switch', unit: '', write: true };
    }
    if (field === 'lock' || field === 'lockState') {
        return { id: 'lock', name: 'Locked', type: 'boolean', role: 'switch', unit: '', write: true };
    }
    const mapped = STATE_NAMES[field];
    if (mapped) {
        const [name, unit, role] = mapped;
        const write = ['slidePosition', 'position', 'brightness', 'colorTemperature'].includes(field);
        return { id: field, name, type: 'number', role, unit, write };
    }
    if (typeof value === 'boolean') {
        return { id: field, name: field, type: 'boolean', role: 'sensor', unit: '', write: false };
    }
    if (typeof value === 'number') {
        return { id: field, name: field, type: 'number', role: 'value', unit: '', write: false };
    }
    return { id: field, name: field, type: 'string', role: 'text', unit: '', write: false };
}

function isSwitchType(type) {
    return SWITCH_STATUS_TYPES.has(type) || isPlugType(type);
}

function statusSwitchValue(field, value) {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number') return value === 1;
    if (typeof value === 'string') return ['on', '1', 'true', 'yes', 'open', 'locked'].includes(value.trim().toLowerCase());
    return undefined;
}

class SwitchBotClient {
    constructor(token, secret, fetchImpl = fetch) {
        this.token = token;
        this.secret = secret;
        this.fetch = fetchImpl;
    }

    async request(path, method = 'GET', body) {
        const timestamp = Date.now().toString();
        const nonce = crypto.randomUUID();
        const signature = crypto.createHmac('sha256', this.secret)
            .update(this.token + timestamp + nonce)
            .digest('base64');
        const headers = {
            Authorization: this.token,
            sign: signature,
            t: timestamp,
            nonce,
        };
        const options = {
            method,
            headers,
            redirect: 'error',
            signal: AbortSignal.timeout(10000),
        };
        if (body !== undefined) {
            headers['Content-Type'] = 'application/json; charset=utf8';
            options.body = JSON.stringify(body);
        }
        const response = await this.fetch(`${API_URL}${path}`, {
            ...options,
        });
        if (!response.ok) {
            throw new Error(`SwitchBot HTTP ${response.status}`);
        }
        const result = await response.json();
        if (result.statusCode !== 100) {
            throw new Error(`SwitchBot API status ${Number(result.statusCode) || 'unknown'}`);
        }
        return result.body;
    }

    async get(path) {
        return this.request(path);
    }

    async command(deviceId, command, parameter = 'default', commandType = 'command') {
        if (command !== 'turnOn' && command !== 'turnOff') {
            const allowedCommands = new Set([
                'press', 'lock', 'unlock', 'setPosition', 'setBrightness',
                'setColorTemperature', 'setColor',
            ]);
            if (!allowedCommands.has(command)) throw new Error('Unsupported SwitchBot command');
        }
        return this.request(`/devices/${encodeURIComponent(deviceId)}/commands`, 'POST', {
            command,
            parameter,
            commandType,
        });
    }

    async devices() {
        const body = await this.get('/devices');
        if (!body || !Array.isArray(body.deviceList)) {
            throw new Error('Invalid SwitchBot device list');
        }
        return body.deviceList;
    }

    async status(deviceId) {
        const body = await this.get(`/devices/${encodeURIComponent(deviceId)}/status`);
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
            throw new Error('Invalid SwitchBot device status');
        }
        return body;
    }
}

module.exports = {
    SwitchBotClient,
    channelsForType,
    isPlugType,
    isRemoteType,
    isSwitchType,
    stateIdsForType,
    stateIdsForStatus,
    stateSpecForField,
    statusSwitchValue,
};
