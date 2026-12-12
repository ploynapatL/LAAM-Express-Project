const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../app');

const parcel = {
  senderName: 'A', senderPhone: '0811111111', senderAddress: 'Origin street',
  receiverName: 'B', receiverPhone: '0822222222', receiverAddress: 'Destination street',
  serviceType: 'Standard', parcelType: 'Box', weight: '1.25'
};

async function fixture(t, repository) {
  const token = 'r'.repeat(40);
  const server = createApp({
    accounts: { findSession: async () => ({ customer_id: 7 }) },
    repository: { findEmployee: async () => ({ employee_id: 5, role: 'Pickup Rider' }), ...repository },
    riderTokens: { [token]: 5 }
  }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const headers = {
    customer: { Cookie: 'laam_session=' + 'c'.repeat(43) },
    rider: { Authorization: 'Bearer ' + token }
  };
  return (body, who = 'customer', path = '/parcels', extra = {}) =>
    fetch('http://127.0.0.1:' + server.address().port + '/api' + path, {
      method: path === '/parcels' ? 'POST' : 'PATCH',
      headers: { 'Content-Type': 'application/json', ...headers[who], ...extra },
      body: JSON.stringify(body)
    });
}

test('booking uses session identity and generates a fresh public number', async t => {
  const request = await fixture(t, { async createParcel(id, number, data) {
    assert.equal(id, 7);
    assert.match(number, /^LAAM[A-F0-9]{16}$/);
    assert.deepEqual(data, { ...parcel, weight: 1.25 });
    return true;
  } });
  const response = await request({ ...parcel, customerId: 2, rider: 3, currentStatus: 'Delivered' });
  assert.equal(response.status, 201);
  const created = await response.json();
  assert.equal(created.currentStatus, 'Parcel Created');
  assert.notEqual(created.trackingNumber, (await (await request(parcel)).json()).trackingNumber);
});

test('reject unauthenticated, cross-origin and invalid bookings, and report no riders', async t => {
  const request = await fixture(t, { createParcel: async () => false });
  assert.equal((await request(parcel, 'guest')).status, 401);
  assert.equal((await request(parcel, 'customer', '/parcels', { Origin: 'https://other.example' })).status, 403);
  for (const invalid of [{ weight: 0 }, { weight: '1.234' }, { parcelType: 'Frozen' },
    { senderPhone: 'abc' }, { receiverAddress: '  ' }]) {
    assert.equal((await request({ ...parcel, ...invalid })).status, 400);
  }
  assert.equal((await request(parcel)).status, 503);
});

test('rider updates require a delivery task, valid role and proof at completion', async t => {
  const request = await fixture(t, { async advanceDelivery(id, task, status, proof) {
    assert.deepEqual([id, task, status, proof], [5, 3, 'Delivered', 'receipt']);
    return 'ok';
  } });
  const path = '/tasks/D-3/status';
  const body = { status: 'Delivered', proof: ' receipt ', employeeId: 2 };
  assert.equal((await request(body, 'guest', path)).status, 401);
  assert.equal((await request(body, 'customer', path)).status, 403);
  assert.equal((await request(body, 'rider', '/tasks/P-3-O-1/status')).status, 400);
  assert.equal((await request({ ...body, proof: ' ' }, 'rider', path)).status, 400);
  assert.equal((await request(body, 'rider', path)).status, 200);
});

test('tracking uses public provinces and preserves existing destination zones', () => {
  const { publicLocations } = require('../repositories/parcel-locations');
  const addresses = {
    sender_address: '123 ถนนสุขุมวิท กทม. 10110',
    receiver_address: '456 ถนนทดสอบ อ.เมือง จ.เชียงใหม่ 50200 ประเทศไทย'
  };
  assert.deepEqual(publicLocations(addresses), { origin: 'Bangkok', destination: 'Chiang Mai' });
  assert.equal(publicLocations({ ...addresses, destination_zone: 'Zone B' }).destination, 'Zone B');
  assert.deepEqual(publicLocations({
    sender_address: '101 Main Road, NONTHABURI, 11000, Thailand',
    receiver_address: '42 Demo Street, Chiang Mai 50200', destination_zone: '  '
  }), { origin: 'Nonthaburi', destination: 'Chiang Mai' });
  assert.deepEqual(publicLocations({
    sender_address: '123 Bangkok Road', receiver_address: 'Private residence 10000'
  }), { origin: null, destination: null });
  assert.deepEqual(publicLocations({}), { origin: null, destination: null });
});
