'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const Module = require('node:module');

class MockAdapter extends EventEmitter {
    constructor() {
        super();
        this.objects = {};
        this.states = {};
        this.namespace = 'switchbot-energy.0';
        this.config = {};
        this.log = { warn() {}, error() {} };
    }

    async setObjectNotExistsAsync(id, object) { this.objects[id] = object; }
    async setStateAsync(id, value, ack) { this.states[id] = { value, ack }; }
    async delStateAsync(id) { delete this.states[id]; }
    async delObjectAsync(id) { delete this.objects[id]; }
    sendTo(from, command, response, callback) { this.reply = { from, command, response, callback }; }
    setTimeout(callback, delay) { this.scheduled = { callback, delay }; return this.scheduled; }
    clearTimeout(timer) { this.cleared = timer; }
}

const originalLoad = Module._load;
Module._load = function (request, ...args) {
    return request === '@iobroker/adapter-core' ? { Adapter: MockAdapter } : originalLoad.call(this, request, ...args);
};
const createAdapter = require('../main');
Module._load = originalLoad;

test('polls supported devices and writes W and kWh for each channel', async () => {
    const adapter = createAdapter();
    adapter.interval = 300000;
    adapter.client = {
        devices: async () => [
            { deviceId: 'ABC', deviceName: 'Plug', deviceType: 'Plug Mini (EU)' },
            { deviceId: 'DEF', deviceName: 'Relay', deviceType: 'Relay Switch 2PM' },
            { deviceId: 'GHI', deviceType: 'Plug Mini (US)' },
        ],
        status: async id => id === 'ABC'
            ? { power: 125, usedElectricity: 30000, switchStatus: 1 }
            : {
                switch1Power: 5,
                switch1UsedElectricity: 60000,
                switch2Power: 0,
                switch2UsedElectricity: 0,
                switchStatus: 0,
            },
    };
    await adapter.poll();
    assert.deepEqual(adapter.states['devices.ABC.power'], { value: 125, ack: true });
    assert.deepEqual(adapter.states['devices.ABC.energyToday'], { value: 0.5, ack: true });
    assert.deepEqual(adapter.states['devices.DEF.switch1.energyToday'], { value: 1, ack: true });
    assert.deepEqual(adapter.states['devices.DEF.switch2.power'], { value: 0, ack: true });
    assert.equal(adapter.objects['devices.ABC.energyToday'].common.unit, 'kWh');
    assert.deepEqual(adapter.states['devices.GHI.switch'], { value: false, ack: true });
    assert.equal(adapter.objects['devices.GHI.power'], undefined);
    assert.equal(adapter.states['info.connection'].value, true);
    assert.equal(adapter.scheduled.delay, 300000);
    adapter.onUnload(() => {});
    assert.equal(adapter.cleared, adapter.scheduled);
});

test('creates generic measurement states for other status-supported devices', async () => {
    const adapter = createAdapter();
    adapter.interval = 300000;
    adapter.client = {
        devices: async () => [
            { deviceId: 'MET', deviceName: 'Meter', deviceType: 'Meter' },
            { deviceId: 'CUR', deviceName: 'Curtain', deviceType: 'Curtain' },
            { deviceId: 'BOT', deviceName: 'Bot', deviceType: 'Bot' },
        ],
        status: async id => id === 'MET'
            ? { temperature: 21.5, humidity: 48, battery: 90 }
            : id === 'CUR'
                ? { slidePosition: 50, battery: 80 }
                : { battery: 60 },
    };
    await adapter.poll();
    assert.equal(adapter.states['devices.MET.temperature'].value, 21.5);
    assert.equal(adapter.states['devices.MET.humidity'].value, 48);
    assert.equal(adapter.states['devices.CUR.slidePosition'].value, 50);
    assert.equal(adapter.objects['devices.CUR.slidePosition'].common.write, true);
    assert.equal(adapter.objects['devices.BOT.press'].common.role, 'button');
    assert.equal(adapter.states['info.connection'].value, true);
});

test('gates lock, Bot and position commands by discovered controllable states', async () => {
    const adapter = createAdapter();
    adapter.interval = 300000;
    const commands = [];
    adapter.client = {
        devices: async () => [
            { deviceId: 'LOCK', deviceType: 'Lock' },
            { deviceId: 'CUR', deviceType: 'Curtain' },
            { deviceId: 'BOT', deviceType: 'Bot' },
        ],
        status: async id => id === 'LOCK'
            ? { lockState: 'locked' }
            : id === 'CUR'
                ? { slidePosition: 50 }
                : { battery: 60 },
        command: async (id, command, parameter = 'default') => commands.push({ id, command, parameter }),
    };
    await adapter.poll();
    await adapter.onStateChange('switchbot-energy.0.devices.LOCK.lock', { val: false, ack: false });
    await adapter.onStateChange('switchbot-energy.0.devices.CUR.slidePosition', { val: 75, ack: false });
    await adapter.onStateChange('switchbot-energy.0.devices.BOT.press', { val: true, ack: false });
    assert.deepEqual(commands, [
        { id: 'LOCK', command: 'unlock', parameter: 'default' },
        { id: 'CUR', command: 'setPosition', parameter: '75' },
        { id: 'BOT', command: 'press', parameter: 'default' },
    ]);
});

test('creates switch controls for plugs and sends unacknowledged changes to the API', async () => {
    const adapter = createAdapter();
    adapter.interval = 300000;
    const commands = [];
    adapter.client = {
        devices: async () => [
            { deviceId: 'ABC', deviceType: 'Plug Mini (EU)' },
            { deviceId: 'DEF', deviceType: 'Plug Mini (US)' },
        ],
        status: async id => id === 'ABC'
            ? { power: 12, usedElectricity: 600, switchStatus: 1 }
            : { switchStatus: 0 },
        command: async (id, command) => commands.push({ id, command }),
    };
    await adapter.poll();
    assert.deepEqual(adapter.objects['devices.ABC.switch'].common, {
        name: 'Switch', type: 'boolean', role: 'switch', read: true, write: true,
    });
    assert.deepEqual(adapter.states['devices.ABC.switch'], { value: true, ack: true });
    assert.deepEqual(adapter.states['devices.DEF.switch'], { value: false, ack: true });
    assert.equal(adapter.objects['devices.DEF.power'], undefined);

    await adapter.onStateChange('switchbot-energy.0.devices.ABC.switch', { val: false, ack: false });
    await adapter.onStateChange('devices.ABC.switch', { val: true, ack: true });
    await adapter.onStateChange('devices.ABC.power', { val: false, ack: false });
    assert.deepEqual(commands, [{ id: 'ABC', command: 'turnOff' }]);
    assert.deepEqual(adapter.states['devices.ABC.switch'], { value: false, ack: true });
});

test('discovers device states while preserving selections and unsupported devices', async () => {
    const adapter = createAdapter();
    adapter.client = { devices: async () => [
        { deviceId: 'ABC', deviceName: 'Plug', deviceType: 'Plug Mini (EU)' },
        { deviceId: 'DEF', deviceName: 'Relay', deviceType: 'Relay Switch 2PM' },
        { deviceId: 'XYZ', deviceName: 'Meter', deviceType: 'Meter' },
    ] };
    const previous = [
        { id: 'devices.ABC.switch', enabled: false },
        { id: 'devices.OLD.power', enabled: false, name: 'Old', supported: true },
    ];
    await adapter.onMessage({ from: 'admin.0', command: 'listDeviceStates',
        message: { deviceStates: previous }, callback: 1 });
    const rows = adapter.reply.response.native.deviceStates;
    assert.equal(rows.find(row => row.id === 'devices.ABC.switch').enabled, false);
    assert.equal(rows.find(row => row.id === 'devices.ABC.power').enabled, true);
    assert.equal(rows.find(row => row.id === 'devices.DEF.switch2.energyToday').enabled, true);
    assert.equal(rows.find(row => row.id === 'devices.XYZ').supported, false);
    assert.equal(rows.find(row => row.id === 'devices.OLD.power').enabled, false);
});

test('deletes disabled states and prevents updates or switch commands until re-enabled', async () => {
    const adapter = createAdapter();
    adapter.config.deviceStates = [
        { id: 'devices.ABC.switch', enabled: false },
        { id: 'devices.ABC.energyToday', enabled: false },
        { id: 'devices.DEF.switch2.power', enabled: false },
        { id: 'info.connection', enabled: false },
    ];
    for (const id of ['devices.ABC.switch', 'devices.ABC.energyToday', 'devices.DEF.switch2.power', 'info.connection']) {
        adapter.objects[id] = {};
        adapter.states[id] = { value: 1, ack: true };
    }
    await adapter.applyStateSettings();
    assert.equal(adapter.objects['devices.ABC.switch'], undefined);
    assert.equal(adapter.states['devices.ABC.switch'], undefined);
    assert.equal(adapter.states['devices.DEF.switch2.power'], undefined);
    assert.ok(adapter.objects['info.connection']);
    adapter.interval = 300000;
    let commands = 0;
    adapter.client = {
        devices: async () => [
            { deviceId: 'ABC', deviceType: 'Plug Mini (EU)' },
            { deviceId: 'DEF', deviceType: 'Relay Switch 2PM' },
        ],
        status: async id => id === 'ABC' ? { power: 12 } : {
            switch1Power: 1, switch1UsedElectricity: 0, switch2UsedElectricity: 0,
        },
        command: async () => commands++,
    };
    await adapter.poll();
    await adapter.onStateChange('switchbot-energy.0.devices.ABC.switch', { val: true, ack: false });
    assert.equal(commands, 0);
    assert.equal(adapter.states['devices.ABC.power'].value, 12);
    assert.equal(adapter.states['devices.ABC.energyToday'], undefined);
    assert.equal(adapter.objects['devices.DEF.switch2.power'], undefined);
    assert.equal(adapter.states['info.connection'].value, true);

    adapter.config.deviceStates = [];
    await adapter.applyStateSettings();
    adapter.client.status = async () => ({ power: 12, usedElectricity: 600, switchStatus: 0 });
    adapter.client.devices = async () => [{ deviceId: 'ABC', deviceType: 'Plug Mini (EU)' }];
    await adapter.poll();
    assert.equal(adapter.states['devices.ABC.energyToday'].value, 0.01);
    assert.equal(adapter.states['devices.ABC.switch'].value, false);
});

test('reports discovery failures without replacing settings', async () => {
    const adapter = createAdapter();
    adapter.client = { devices: async () => { throw new Error('unavailable'); } };
    await adapter.onMessage({ from: 'admin.0', command: 'listDeviceStates', callback: 1 });
    assert.match(adapter.reply.response.error, /unavailable/);
    assert.equal(adapter.reply.response.native, undefined);
});

test('keeps old values on missing measurements and continues other devices', async () => {
    const adapter = createAdapter();
    adapter.interval = 300000;
    adapter.states['devices.ABC.energyToday'] = { value: 4, ack: true };
    adapter.client = {
        devices: async () => [
            { deviceId: 'ABC', deviceType: 'Plug Mini (EU)' },
            { deviceId: 'DEF', deviceType: 'Plug Mini (EU)' },
        ],
        status: async id => id === 'ABC'
            ? { power: 10, usedElectricity: null, switchStatus: 1 }
            : { power: 2, usedElectricity: 1200, switchStatus: 0 },
    };
    await adapter.poll();
    assert.equal(adapter.states['devices.ABC.energyToday'].value, 4);
    assert.equal(adapter.states['devices.DEF.energyToday'].value, 0.02);
    assert.equal(adapter.states['info.connection'].value, false);
});

test('reports API failures and retries on the next interval', async () => {
    const adapter = createAdapter();
    adapter.interval = 60000;
    adapter.client = { devices: async () => { throw new Error('unavailable'); } };
    await adapter.poll();
    assert.equal(adapter.states['info.connection'].value, false);
    assert.equal(adapter.scheduled.delay, 60000);
});

test('does not publish measurements reported for an offline device', async () => {
    const adapter = createAdapter();
    adapter.interval = 60000;
    adapter.client = {
        devices: async () => [{ deviceId: 'ABC', deviceType: 'Outdoor Plug (EU)' }],
        status: async () => ({ onlineStatus: 'offline', power: 12, usedElectricity: 60000 }),
    };
    await adapter.poll();
    assert.equal(adapter.states['devices.ABC.power'], undefined);
    assert.equal(adapter.states['info.connection'].value, false);
});
