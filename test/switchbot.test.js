'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {
    SwitchBotClient,
    channelsForType,
    isPlugType,
    isRemoteType,
    stateIdsForStatus,
} = require('../lib/switchbot');

test('signs the API request and discovers devices', async () => {
    let request;
    const client = new SwitchBotClient('token', 'secret', async (url, options) => {
        request = { url, options };
        return { ok: true, json: async () => ({ statusCode: 100, body: { deviceList: [{ deviceId: 'ABC' }] } }) };
    });
    assert.deepEqual(await client.devices(), [{ deviceId: 'ABC' }]);
    assert.equal(request.url, 'https://api.switch-bot.com/v1.1/devices');
    assert.equal(request.options.redirect, 'error');
    const headers = request.options.headers;
    assert.equal(headers.Authorization, 'token');
    assert.equal(headers.sign, crypto.createHmac('sha256', 'secret')
        .update('token' + headers.t + headers.nonce).digest('base64'));
});

test('encodes device IDs and rejects HTTP, API and malformed responses', async () => {
    const client = new SwitchBotClient('token', 'secret', async url => {
        assert.equal(url, 'https://api.switch-bot.com/v1.1/devices/a%2Fb/status');
        return { ok: false, status: 401 };
    });
    await assert.rejects(client.status('a/b'), /HTTP 401/);
    client.fetch = async () => ({ ok: true, json: async () => ({ statusCode: 190 }) });
    await assert.rejects(client.devices(), /API status 190/);
    client.fetch = async () => ({ ok: true, json: async () => ({ statusCode: 100, body: {} }) });
    await assert.rejects(client.devices(), /Invalid SwitchBot device list/);
    client.fetch = async () => ({ ok: true, json: async () => ({ statusCode: 100, body: null }) });
    await assert.rejects(client.status('ABC'), /Invalid SwitchBot device status/);
});

test('sends signed on/off commands to the device commands endpoint', async () => {
    let request;
    const client = new SwitchBotClient('token', 'secret', async (url, options) => {
        request = { url, options };
        return { ok: true, json: async () => ({ statusCode: 100, body: {} }) };
    });
    await client.command('ABC/DEF', 'turnOn');
    assert.equal(request.url, 'https://api.switch-bot.com/v1.1/devices/ABC%2FDEF/commands');
    assert.equal(request.options.method, 'POST');
    assert.equal(request.options.headers['Content-Type'], 'application/json; charset=utf8');
    assert.deepEqual(JSON.parse(request.options.body), {
        command: 'turnOn',
        parameter: 'default',
        commandType: 'command',
    });
    await assert.rejects(client.command('ABC', 'toggle'), /Unsupported SwitchBot command/);
});

test('maps documented device types without treating US/JP minutes as energy', () => {
    assert.deepEqual(channelsForType('Plug Mini (EU)'), [{ id: '', power: 'power', energy: 'usedElectricity' }]);
    assert.deepEqual(channelsForType('Relay Switch 2PM'), [
        { id: 'switch1', power: 'switch1Power', energy: 'switch1UsedElectricity' },
        { id: 'switch2', power: 'switch2Power', energy: 'switch2UsedElectricity' },
    ]);
    assert.deepEqual(channelsForType('Plug Mini (US)'), []);
    assert.deepEqual(channelsForType('Plug Mini (JP)'), []);
    assert.equal(isPlugType('Plug Mini (US)'), true);
    assert.equal(isPlugType('Relay Switch 1PM'), false);
});

test('discovers generic status fields and excludes virtual remote devices', () => {
    assert.deepEqual(
        stateIdsForStatus({
            temperature: 21.5,
            humidity: 48,
            battery: 90,
            lockState: 'locked',
            switchStatus: 1,
            slidePosition: 50,
        }),
        ['temperature', 'humidity', 'battery', 'lock', 'switch', 'slidePosition'],
    );
    assert.equal(isRemoteType('Virtual infrared remote devices'), true);
});

test('normalizes string switch states', () => {
    const { statusSwitchValue } = require('../lib/switchbot');
    assert.equal(statusSwitchValue('powerStatus', 'on'), true);
    assert.equal(statusSwitchValue('powerStatus', 'off'), false);
    assert.equal(statusSwitchValue('switchStatus', '1'), true);
    assert.equal(statusSwitchValue('switchStatus', '0'), false);
});
