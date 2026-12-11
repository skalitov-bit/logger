'use strict';
// Pure decoder: no sockets, timers, ECU writes or automatic diagnostic requests.
const profile = require('./profile-00005D55468205.json');
const f32 = Math.fround;
function roundEven(value, digits) {
    const scale = Math.pow(10, digits), x = value * scale, lo = Math.floor(x);
    const fraction = x - lo;
    return (fraction < 0.5 ? lo : fraction > 0.5 ? lo + 1 : lo % 2 === 0 ? lo : lo + 1) / scale;
}
function display(channel, value) {
    switch (channel.mhd_conversion) {
    case 'hPa_to_PSI': value = f32(value * f32(0.0145038)); break;
    case 'bar_to_PSI': value = f32(value * f32(14.5038)); break;
    case 'C_to_F': value = f32(f32(roundEven(value, 0) * f32(1.8)) + 32); break;
    case 'lambda_to_AFR14.7': value = f32(value * f32(14.7)); break;
    case 'identity': break;
    default: throw new Error('Unsupported conversion');
    }
    return roundEven(value, channel.mhd_decimals);
}
function dataFromReply(group, reply, selected) {
    const profile=selected||module.exports.profile;
    const spec = profile.groups[group];
    if (!spec) throw new Error('Unknown group');
    const b = Buffer.from(reply);
    if (b.length !== spec.data_bytes + 3 || b[0] !== 0x62 || b.readUInt16BE(1) !== parseInt(group, 16)) {
        throw new Error('Unexpected UDS reply for ' + group);
    }
    return b.slice(3);
}
function decodeCycle(f300Reply, f302Reply, selected) {
    const profile=selected||module.exports.profile;
    // Both replies must belong to the same polling cycle. The caller retains
    // their individual receive times; these packets are not simultaneous.
    const groups = {f300: dataFromReply('f300', f300Reply,profile), f302: dataFromReply('f302', f302Reply,profile)};
    const values = [];
    return profile.channels.map(c => {
        const bytes = groups[c.group].slice(c.offset, c.offset + c.size);
        const raw = c.byteorder === 'big'
            ? (c.signed ? bytes.readIntBE(0, c.size) : bytes.readUIntBE(0, c.size))
            : (c.signed ? bytes.readIntLE(0, c.size) : bytes.readUIntLE(0, c.size));
        let value = f32(f32(f32(raw) * f32(c.factor)) + f32(c.add));
        if (c.subtract_channel !== undefined) value = f32(value - values[c.subtract_channel]);
        values.push(value);
        return {name: c.name, value, unit: c.unit, mhdCsvValue: display(c, value), rawHex: bytes.toString('hex')};
    });
}
function setupSequence(prgid, calid, selected) {
    const profile=selected||module.exports.profile;
    if (prgid !== profile.rom_prgid || calid !== profile.calid) throw new Error('ROM mismatch');
    // Return bytes only. Transport, positive-response checks and MGU testing
    // remain the caller's responsibility. Do not replay the full ENET startup.
    return ['2c03f300', '2c03f302'].concat(profile.define_requests.map(x => x.uds_request)).map(x => Buffer.from(x, 'hex'));
}
module.exports = {profile, decodeCycle, dataFromReply, setupSequence, roundEven};
