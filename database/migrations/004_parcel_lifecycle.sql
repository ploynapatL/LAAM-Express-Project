-- Feature owner: Harit Prachuabmoh (Anfield). Apply after 003 as the schema owner.
BEGIN;

-- Keep legacy shipments and the existing order vocabulary valid.
ALTER TABLE parcel DROP CONSTRAINT chk_parcel_status,
  ADD CONSTRAINT chk_parcel_status CHECK (current_status IN
    ('Order Created','Parcel Created','Picked Up','In Transit','Out for Delivery','Delivered','Failed','Returned'));
ALTER TABLE parcel_status_history DROP CONSTRAINT chk_history_status,
  ADD CONSTRAINT chk_history_status CHECK (status IN
    ('Order Created','Parcel Created','Picked Up','In Transit','Out for Delivery','Delivered','Failed','Returned'));

CREATE OR REPLACE FUNCTION validate_parcel_status_change()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.current_status IS NOT DISTINCT FROM OLD.current_status THEN RETURN NEW; END IF;
  IF NOT COALESCE(CASE
    WHEN OLD.current_status IN ('Order Created','Parcel Created') THEN NEW.current_status IN ('Picked Up','Failed')
    WHEN OLD.current_status = 'Picked Up' THEN NEW.current_status IN ('In Transit','Failed')
    WHEN OLD.current_status = 'In Transit' THEN NEW.current_status IN ('Out for Delivery','Failed')
    WHEN OLD.current_status = 'Out for Delivery' THEN NEW.current_status IN ('Delivered','Failed')
    WHEN OLD.current_status = 'Failed' THEN NEW.current_status IN ('Out for Delivery','Returned')
    ELSE false END, false) THEN
    RAISE EXCEPTION 'Invalid status transition: % -> %', OLD.current_status, NEW.current_status;
  END IF;
  RETURN NEW;
END;
$$;

-- Existing update_parcel_status inserts use this default. Record the time after row locks,
-- even when several events are written in one transaction.
ALTER TABLE parcel_status_history ALTER COLUMN timestamp SET DEFAULT clock_timestamp();

CREATE INDEX IF NOT EXISTS idx_delivery_active_employee ON delivery(employee_id)
  WHERE delivery_status IN ('Pending','In Transit');

-- A single call commits the order, parcel, event and assignment together.
CREATE OR REPLACE FUNCTION create_web_parcel(
  customer_key integer, tracking text, sender text, sender_tel text, origin_address text,
  receiver text, receiver_tel text, destination_address text, service text, kind text, kg numeric
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  rider integer;
  new_order integer;
  new_parcel integer;
BEGIN
  -- Serialize dispatch decisions. The following statement reads a fresh snapshot
  -- under READ COMMITTED, including the previous dispatch even on another server.
  PERFORM pg_advisory_xact_lock(205, 4);
  WITH active AS (
    SELECT employee_id FROM delivery WHERE delivery_status IN ('Pending','In Transit')
    UNION ALL
    SELECT p.employee_id FROM pickup p JOIN orders o ON o.pickup_id = p.pickup_id
    WHERE COALESCE(p.pickup_result, 'Scheduled') = 'Scheduled'
  )
  SELECT e.employee_id INTO rider
  FROM employee e JOIN web_account a ON a.employee_id = e.employee_id
  LEFT JOIN active w ON w.employee_id = e.employee_id
  WHERE e.role IN ('Delivery Rider','Pickup Rider')
  GROUP BY e.employee_id ORDER BY count(w.employee_id), e.employee_id LIMIT 1;
  IF rider IS NULL THEN RETURN false; END IF;

  INSERT INTO orders(customer_id, sender_name, sender_phone, sender_address,
    receiver_name, receiver_phone, receiver_address, service_type, order_date)
  VALUES (customer_key, sender, sender_tel, origin_address, receiver, receiver_tel,
    destination_address, service, clock_timestamp()) RETURNING order_id INTO new_order;
  INSERT INTO parcel(order_id, tracking_number, parcel_type, weight, current_status)
    VALUES (new_order, tracking, kind, kg, 'Parcel Created') RETURNING parcel_id INTO new_parcel;
  INSERT INTO parcel_status_history(parcel_id, status, location)
    VALUES (new_parcel, 'Parcel Created', 'Online booking');
  INSERT INTO delivery(parcel_id, employee_id) VALUES (new_parcel, rider);
  RETURN true;
END;
$$;

-- Only the assigned rider may advance an open delivery, one step per request.
CREATE OR REPLACE FUNCTION advance_web_delivery(
  rider integer, task integer, requested text, proof text
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  shipment record;
  expected text;
BEGIN
  SELECT p.tracking_number, p.current_status, p.order_id, d.delivery_status
  INTO shipment FROM delivery d JOIN parcel p ON p.parcel_id = d.parcel_id
  JOIN employee e ON e.employee_id = d.employee_id
  WHERE d.delivery_id = task AND d.employee_id = rider AND e.role IN ('Delivery Rider','Pickup Rider')
  FOR UPDATE OF d, p;
  IF NOT FOUND THEN RETURN 'missing'; END IF;
  expected := CASE shipment.current_status
    WHEN 'Parcel Created' THEN 'Picked Up'
    WHEN 'Order Created' THEN 'Picked Up'
    WHEN 'Picked Up' THEN 'In Transit'
    WHEN 'In Transit' THEN 'Out for Delivery'
    WHEN 'Out for Delivery' THEN 'Delivered'
  END;
  IF shipment.delivery_status NOT IN ('Pending','In Transit') OR expected IS NULL
     OR requested IS DISTINCT FROM expected THEN RETURN 'conflict'; END IF;
  IF requested = 'Delivered' AND NULLIF(btrim(proof), '') IS NULL THEN RETURN 'proof'; END IF;

  -- Public history never contains a private address, phone number or proof.
  PERFORM update_parcel_status(shipment.tracking_number, requested::varchar,
    (CASE requested WHEN 'Picked Up' THEN 'Origin' WHEN 'In Transit' THEN 'On route'
      WHEN 'Out for Delivery' THEN 'Destination area' ELSE 'Destination' END)::varchar, rider);
  UPDATE orders SET order_status = requested WHERE order_id = shipment.order_id;
  UPDATE delivery SET
    delivery_status = CASE WHEN requested = 'Delivered' THEN 'Delivered' ELSE 'In Transit' END,
    delivery_date = CASE WHEN requested = 'Delivered' THEN clock_timestamp() END,
    proof_of_delivery = CASE WHEN requested = 'Delivered' THEN btrim(proof) END
  WHERE delivery_id = task AND employee_id = rider;
  RETURN 'ok';
END;
$$;

REVOKE ALL ON FUNCTION create_web_parcel(integer,text,text,text,text,text,text,text,text,text,numeric),
  advance_web_delivery(integer,integer,text,text) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'laam_backend_reader') THEN
    GRANT SELECT (sender_address) ON orders TO laam_backend_reader;
    GRANT EXECUTE ON FUNCTION create_web_parcel(integer,text,text,text,text,text,text,text,text,text,numeric),
      advance_web_delivery(integer,integer,text,text) TO laam_backend_reader;
  END IF;
END;
$$;
COMMIT;
