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

    async command(deviceId, command) {
        if (command !== 'turnOn' && command !== 'turnOff') {
            throw new Error('Unsupported SwitchBot command');
        }
        return this.request(`/devices/${encodeURIComponent(deviceId)}/commands`, 'POST', {
            command,
            parameter: 'default',
            commandType: 'command',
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

module.exports = { SwitchBotClient, channelsForType, isPlugType, stateIdsForType };
