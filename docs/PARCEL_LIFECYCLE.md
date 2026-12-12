# Parcel lifecycle

**Feature owner · Harit Prachuabmoh (Anfield) · [@Skullj3aby](https://github.com/Skullj3aby)**

รับผิดชอบฟอร์มสร้างพัสดุ เลขติดตาม การเลือกไรเดอร์ การอัปเดตสถานะและประวัติที่ลูกค้าเห็น รวมถึงการทดสอบฟีเจอร์นี้

## สำหรับเบว ก่อนนำขึ้น Render

1. ใช้ branch `feature/parcel-lifecycle` ที่มีทั้ง `client` และ `server` ใช้ค่าการเชื่อมต่อเดิมของบริการ
2. ตรวจว่าฐานข้อมูลมี migrations 002 และ 003 แล้ว จากนั้นให้เจ้าของ schema รัน [004_parcel_lifecycle.sql](../database/migrations/004_parcel_lifecycle.sql) ก่อนเปลี่ยนเวอร์ชันเว็บ ฐานข้อมูลเดิมไม่ต้องรัน schema หรือ seed ซ้ำ ถ้าใช้ role จำกัดสิทธิ์ ให้บัญชี backend เป็นสมาชิกของ `laam_backend_reader` ที่ตั้งไว้ก่อน migration
3. ตรวจว่ามีบัญชีเว็บของไรเดอร์อย่างน้อยหนึ่งคน ถ้ายังไม่มี ให้ใช้คำสั่ง provision ใน README กับ employee ID จริง ใช้สองบัญชีขึ้นไปเมื่อต้องการสาธิตการกระจายงาน
4. ใช้คำสั่ง `npm ci` และ `npm start` จาก `server` เปิดหน้าเว็บกับ API จากโดเมนเดียวกัน ตรวจ `/api/health` แล้วลองขั้นตอนด้านล่าง

## สาธิตด้วยสองหน้าต่าง

- เปิดหน้าต่างแรกด้วยบัญชีลูกค้า เลือก **My parcels → Create parcel** กรอกข้อมูลผู้ส่ง ผู้รับ ที่อยู่ น้ำหนัก ประเภทและบริการ ระบบพาไปหน้าเลขติดตามใหม่ทันที สินค้า Chilled และ Frozen ต้องใช้ Express
- เปิดอีกหน้าต่างด้วยบัญชีไรเดอร์ที่ได้รับงาน ดู **Assignments → Unscheduled stops → View details** หน้ารายการที่เปิดอยู่ตรวจงานใหม่ทุก 5 วินาที
- ใช้ปุ่ม **Update status** ทีละขั้น จาก **Parcel Created → Picked Up → In Transit → Out for Delivery → Delivered** ขั้นสุดท้ายต้องกรอกหลักฐานการส่ง เช่น เลขอ้างอิงใบรับของ หลังรับพัสดุแล้วข้อมูลติดต่อและที่อยู่เปลี่ยนจากผู้ส่งเป็นผู้รับ
- หน้าติดตามและ My parcels ตรวจข้อมูลทุก 15 วินาทีเมื่อเปิดดูอยู่ ลูกค้าค้นเลขซ้ำได้ทันที ประวัติสาธณะไม่แสดงเบอร์โทร ที่อยู่เต็ม หรือหลักฐานการส่ง

## Origin และ Destination

หน้า Tracking สาธารณะใช้โซนปลายทางเดิมก่อน เช่น Zone B หากไม่มีโซน ระบบอ่านชื่อจังหวัดจากท้ายที่อยู่ผู้รับ ส่วนต้นทางใช้จังหวัดจากที่อยู่ผู้ส่ง กรอกจังหวัดภาษาไทยหรืออังกฤษก่อนรหัสไปรษณีย์ เช่น `จ.เชียงใหม่ 50200` หรือ `Bangkok 10110` ระบบแสดงชื่อจังหวัดเป็นภาษาอังกฤษโดยไม่ส่งที่อยู่เต็มผ่าน API สาธารณะ

หากระบุจังหวัดหรือโซนไม่ได้ หน้า Tracking สาธารณะแสดง Not available เฉพาะเจ้าของที่เข้าสู่ระบบจะเห็นที่อยู่ที่กรอกไว้ผ่าน `/api/parcels/me` ทั้งพัสดุเดิมและพัสดุใหม่ใช้ข้อมูลที่บันทึกไว้แล้ว ไม่ต้องรัน migration เพิ่มจาก 004

## กติกาการมอบหมาย

ระบบสร้างงานประเภท delivery หนึ่งงานต่อพัสดุ ให้ไรเดอร์คนเดียวรับและส่งจนจบ ทั้ง Pickup Rider และ Delivery Rider ที่มีบัญชีเว็บรับงานนี้ได้ ระบบรวมงานส่ง Pending และ In Transit กับงานรับ Scheduled ตามจำนวนรายการในหน้า Assignments หากจำนวนเท่ากันเลือก employee ID ต่ำกว่าก่อน งานที่เสร็จแล้วไม่เพิ่มภาระงาน ในกรณีไม่มีไรเดอร์ที่มีบัญชี ระบบปฏิเสธการสร้างโดยไม่ทิ้งรายการค้าง

การบันทึกใช้ PostgreSQL transaction เดียวต่อคำสั่ง ฟังก์ชันสร้างงานใช้ advisory lock ก่อนนับงานภายใต้ READ COMMITTED ส่วนการเปลี่ยนสถานะล็อกแถวงานและพัสดุ ตรวจผู้รับผิดชอบ และเรียก `update_parcel_status` เพื่อเพิ่มประวัติ ระบบยังรองรับพัสดุเดิมที่ใช้ Order Created โดยเก็บสถานะเริ่มต้นของตาราง orders ตามเดิม ขั้นตอนนี้ไม่เรียกเก็บเงิน

## API

| Method | Path | Result |
| --- | --- | --- |
| POST | `/api/parcels` | Customer session. Returns 201 with trackingNumber and currentStatus. |
| GET | `/api/riders/me/route` | Assigned tasks with trackingNumber and nextStatus for deliveries. |
| PATCH | `/api/tasks/D-{id}/status` | Assigned rider only. Send status and, for Delivered, proof (1–255 characters). |
| GET | `/api/parcels/me` | Signed-in customer's parcels. |
| GET | `/api/tracking/{trackingNumber}` | Public status history, latest first. |

Example booking body (JSON)

```json
{
  "senderName": "A", "senderPhone": "0811111111", "senderAddress": "Origin street",
  "receiverName": "B", "receiverPhone": "0822222222", "receiverAddress": "Destination street",
  "serviceType": "Standard", "parcelType": "Box", "weight": 1.25
}
```

Write requests use application/json. The server takes the customer or rider ID from authentication. Invalid input returns 400, missing credentials 401, wrong role 403, another rider's task 404, stale or skipped steps 409 and no eligible rider 503.

## Tests

Run `npm run lint` and `npm test` in server. For integration tests, use an isolated PostgreSQL database ending in `_test`, with migrations through 004 and a test schema owner. Set RUN_DB_TESTS=1 and run `npm run test:integration`. Tests roll back their transactions.
