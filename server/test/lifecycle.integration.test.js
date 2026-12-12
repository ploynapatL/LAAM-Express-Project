require('dotenv').config();
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createPostgresRepository } = require('../repositories/postgres-repositories');
const { createAccounts } = require('../repositories/accounts');
const pool = require('../config/db');

test('parcel lifecycle, workload, atomic writes and assignment ownership', {
  skip: process.env.RUN_DB_TESTS !== '1'
}, async t => {
  const db = await pool.connect();
  t.after(async () => {
    try { await db.query('ROLLBACK'); } finally { db.release(); await pool.end(); }
  });
  const one = async (sql, args) => (await db.query(sql, args)).rows[0];
  assert.match((await one('SELECT current_database() AS name')).name, /_test$/);
  await db.query('BEGIN');
  // Isolate test riders from provisioned accounts in this rolled-back transaction.
  await db.query("UPDATE employee SET role = 'Hub Staff' WHERE role IN ('Pickup Rider','Delivery Rider')");
  const repo = createPostgresRepository(db);
  const accounts = createAccounts(db);
  const customer = (await one("INSERT INTO customer(name) VALUES ('Lifecycle') RETURNING customer_id")).customer_id;
  const data = {
    senderName: 'A', senderPhone: '0811111111', senderAddress: 'Origin street',
    receiverName: 'B', receiverPhone: '0822222222', receiverAddress: 'Destination street',
    serviceType: 'Standard', parcelType: 'Box', weight: 1.5
  };
  const prefix = 'IT-' + require('node:crypto').randomUUID().toUpperCase();
  const book = n => repo.createParcel(customer, prefix + n, data);
  assert.equal(await book(0), false);
  assert.equal((await one('SELECT count(*) AS n FROM orders WHERE customer_id=$1', [customer])).n, '0');
  async function provision(role) {
    const id = (await one("INSERT INTO employee(name,role) VALUES ('Test', $1) RETURNING employee_id", [role])).employee_id;
    await db.query("INSERT INTO web_account(username,email,password_hash,employee_id) VALUES ($1,$2,'unused',$3)",
      ['test-' + id, id + '@lifecycle.test', id]);
    return id;
  }
  const first = await provision('Pickup Rider');
  const second = await provision('Delivery Rider');
  const owner = n => one(`SELECT d.employee_id, d.delivery_id, d.delivery_status, d.delivery_date, d.proof_of_delivery
    FROM delivery d JOIN parcel p USING(parcel_id) WHERE p.tracking_number = $1`, [prefix + n]);
  await book(1);
  await repo.createParcel(customer, prefix + 2, {
    ...data, senderAddress: '12 Test street, Bangkok 10110', receiverAddress: '34 Test street, จ.เชียงใหม่ 50200'
  });
  const route = await repo.findByTrackingNumber(prefix + 2);
  assert.equal(route.origin, 'Bangkok');
  assert.equal(route.destination, 'Chiang Mai');
  assert.equal(JSON.stringify(route).includes('street'), false);
  const task = await owner(1);
  assert.equal(task.employee_id, first);
  assert.equal((await owner(2)).employee_id, second);
  const advance = (id, status, proof = null) => repo.advanceDelivery(id, task.delivery_id, status, proof);
  assert.equal(await advance(second, 'Picked Up'), 'missing');
  assert.equal(await advance(first, 'In Transit'), 'conflict');
  assert.equal(await advance(first, 'Picked Up'), 'ok');
  assert.equal(await advance(first, 'Picked Up'), 'conflict');
  assert.equal(await advance(first, 'In Transit'), 'ok');
  assert.equal(await advance(first, 'Out for Delivery'), 'ok');
  assert.equal(await advance(first, 'Delivered'), 'proof');
  assert.equal(await advance(first, 'Delivered', 'signed'), 'ok');
  assert.equal(await advance(first, 'Delivered', 'again'), 'conflict');
  const done = await owner(1);
  assert.ok(done.delivery_date);
  assert.equal(done.delivery_status, 'Delivered');
  assert.equal(done.proof_of_delivery, 'signed');
  const tracking = await repo.findByTrackingNumber(prefix + 1);
  assert.deepEqual(tracking.history.map(event => event.status),
    ['Delivered', 'Out for Delivery', 'In Transit', 'Picked Up', 'Parcel Created']);
  assert.equal(JSON.stringify(tracking).includes('street'), false);
  assert.equal(tracking.origin, null);
  assert.equal(tracking.destination, null);
  const mine = await accounts.findParcels(customer);
  const delivered = mine.find(p => p.trackingNumber === prefix + 1);
  assert.equal(delivered.currentStatus, 'Delivered');
  assert.equal(delivered.origin, data.senderAddress);
  assert.equal(delivered.destination, data.receiverAddress);
  assert.equal(mine.find(p => p.trackingNumber === prefix + 2).destination, 'Chiang Mai');
  const other = await one("INSERT INTO customer(name) VALUES ('Other') RETURNING customer_id");
  assert.deepEqual(await accounts.findParcels(other.customer_id), []);
  await book(3);
  assert.equal((await owner(3)).employee_id, first);
});
