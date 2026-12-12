// Parcel lifecycle · Feature owner: Harit Prachuabmoh (Anfield)
const { randomBytes } = require('node:crypto');

function parseParcel(body) {
  const parcel = {};
  for (const side of ['sender', 'receiver']) {
    for (const [suffix, max] of [['Name', 100], ['Phone', 20], ['Address', 500]]) {
      const key = side + suffix;
      const value = body?.[key];
      if (typeof value !== 'string' || !value.trim() || value.length > max || value.includes('\0')) return null;
      parcel[key] = value.trim();
    }
    const phone = parcel[side + 'Phone'];
    if (!/^\+?[0-9 ()-]+$/.test(phone) || !/^\d{7,15}$/.test(phone.replace(/\D/g, ''))) return null;
  }
  const { parcelType, serviceType, weight } = body;
  if (!['Document', 'Box', 'Chilled', 'Frozen'].includes(parcelType) ||
      !['Standard', 'Express'].includes(serviceType) ||
      (['Chilled', 'Frozen'].includes(parcelType) && serviceType !== 'Express') ||
      !['number', 'string'].includes(typeof weight) ||
      !/^\d{1,8}(\.\d{1,2})?$/.test(String(weight)) || Number(weight) <= 0) return null;
  return { ...parcel, parcelType, serviceType, weight: Number(weight) };
}

function createParcelHandler(repository, sessionAccount) {
  return async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    try {
      const account = await sessionAccount(req);
      if (!account) return res.status(401).json({ error: 'Sign in to continue.' });
      if (!account.customer_id) return res.status(403).json({ error: 'Customer access required.' });
      const data = parseParcel(req.body);
      if (!data) return res.status(400).json({ error: 'Check both contacts, addresses, parcel type, service and weight.' });
      const trackingNumber = 'LAAM' + randomBytes(8).toString('hex').toUpperCase();
      const assigned = await repository.createParcel(account.customer_id, trackingNumber, data);
      if (!assigned) return res.status(503).json({ error: 'No rider is available. No parcel was created. Please try again later.' });
      res.status(201).json({ trackingNumber, currentStatus: 'Parcel Created' });
    } catch (error) { next(error); }
  };
}

module.exports = { createParcelHandler };
