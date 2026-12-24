-- Mobile inventory writes are admin-only and transactional. Counts use base
-- units; a pack may be a bag/box containing units_per_box items, kg or litres.
CREATE OR REPLACE FUNCTION public.mobile_inventory_stock_action(
  p_product_id uuid, p_action text, p_boxes numeric, p_loose_units numeric,
  p_expected_updated_at timestamptz, p_reason text, p_reference text DEFAULT NULL,
  p_notes text DEFAULT NULL
) RETURNS public.products
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  v_product public.products;
  v_amount numeric;
  v_total numeric;
  v_delta numeric;
  v_boxes numeric;
  v_loose numeric;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role_slug = 'admin') THEN
    RAISE EXCEPTION 'Inventory management is only available to admins.' USING ERRCODE = '42501';
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('received', 'consume', 'stocktake') OR
     p_boxes IS NULL OR p_loose_units IS NULL OR
     p_boxes::text IN ('NaN', 'Infinity', '-Infinity') OR
     p_loose_units::text IN ('NaN', 'Infinity', '-Infinity') OR
     p_boxes < 0 OR p_boxes <> trunc(p_boxes) OR p_loose_units < 0 OR
     p_loose_units <> round(p_loose_units, 3) OR nullif(trim(p_reason), '') IS NULL THEN
    RAISE EXCEPTION 'Enter valid pack and loose-unit counts and a reason.';
  END IF;
  SELECT * INTO v_product FROM public.products WHERE id = p_product_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Inventory product not found.'; END IF;
  IF NOT v_product.is_active THEN RAISE EXCEPTION 'Restore this product before changing stock.'; END IF;
  IF p_expected_updated_at IS NULL OR v_product.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'Stock or product details changed. Refresh inventory and review the count before saving.' USING ERRCODE = '40001';
  END IF;
  IF p_loose_units >= v_product.units_per_box OR
     (v_product.unit_type IN ('item', 'piece') AND p_loose_units <> trunc(p_loose_units)) THEN
    RAISE EXCEPTION 'Loose units must be below the pack size; item counts must be whole numbers.';
  END IF;
  v_amount := p_boxes * v_product.units_per_box + p_loose_units;
  IF p_action <> 'stocktake' AND v_amount <= 0 THEN RAISE EXCEPTION 'Enter stock greater than zero.'; END IF;
  v_total := CASE p_action WHEN 'stocktake' THEN v_amount WHEN 'received' THEN v_product.total_units + v_amount ELSE v_product.total_units - v_amount END;
  IF v_total < 0 THEN RAISE EXCEPTION 'Cannot remove more stock than is available.'; END IF;
  v_delta := v_total - v_product.total_units;
  v_boxes := floor(v_total / v_product.units_per_box);
  v_loose := v_total - v_boxes * v_product.units_per_box;
  UPDATE public.products SET full_boxes = v_boxes, loose_units = v_loose,
    quantity_in_stock = v_total, updated_at = clock_timestamp() WHERE id = p_product_id;
  INSERT INTO public.inventory_movements (
    product_id, movement_type, quantity_change, unit_cost, total_cost,
    boxes_added, units_added, previous_boxes, previous_loose_units,
    new_boxes, new_loose_units, previous_quantity, new_quantity,
    reason, reference, notes, created_by
  ) VALUES (
    p_product_id, CASE WHEN p_action = 'stocktake' THEN 'adjustment' ELSE p_action END,
    v_delta, CASE WHEN v_product.purchase_price > 0 THEN v_product.purchase_price / v_product.units_per_box END,
    CASE WHEN v_product.purchase_price > 0 THEN round(abs(v_delta) * v_product.purchase_price / v_product.units_per_box, 2) END,
    CASE WHEN p_action = 'received' THEN p_boxes WHEN p_action = 'consume' THEN -p_boxes ELSE v_boxes - v_product.full_boxes END,
    CASE WHEN p_action = 'received' THEN p_loose_units WHEN p_action = 'consume' THEN -p_loose_units ELSE v_loose - v_product.loose_units END,
    v_product.full_boxes, v_product.loose_units, v_boxes, v_loose, v_product.total_units, v_total,
    trim(p_reason), nullif(trim(p_reference), ''), nullif(trim(p_notes), ''), auth.uid()
  );
  SELECT * INTO v_product FROM public.products WHERE id = p_product_id;
  RETURN v_product;
END;
$$;
REVOKE ALL ON FUNCTION public.mobile_inventory_stock_action(uuid, text, numeric, numeric, timestamptz, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mobile_inventory_stock_action(uuid, text, numeric, numeric, timestamptz, text, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.mobile_inventory_save_product(
  p_input jsonb, p_product_id uuid DEFAULT NULL, p_expected_updated_at timestamptz DEFAULT NULL
) RETURNS public.products
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  v_product public.products;
  v_old public.products;
  v_name text := nullif(trim(p_input->>'name'), '');
  v_sku text := nullif(trim(p_input->>'sku'), '');
  v_unit text := p_input->>'unit_type';
  v_pack numeric := (p_input->>'units_per_box')::numeric;
  v_price numeric := (p_input->>'purchase_price')::numeric;
  v_reorder numeric := (p_input->>'reorder_level')::numeric;
  v_warning numeric := (p_input->>'warning_threshold')::numeric;
  v_alert numeric := (p_input->>'alert_threshold')::numeric;
  v_initial numeric := coalesce((p_input->>'initial_units')::numeric, 0);
  v_active boolean := (p_input->>'is_active')::boolean;
  v_total numeric;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role_slug = 'admin') THEN
    RAISE EXCEPTION 'Inventory management is only available to admins.' USING ERRCODE = '42501';
  END IF;
  IF v_name IS NULL OR v_sku IS NULL OR v_unit IS NULL OR v_unit NOT IN ('item', 'piece', 'kg', 'litre') OR
     v_pack IS NULL OR v_pack <= 0 OR v_price IS NULL OR v_price < 0 OR
     v_reorder IS NULL OR v_reorder < 0 OR v_warning IS NULL OR v_warning < 0 OR
     v_alert IS NULL OR v_alert < 0 OR v_alert > v_warning OR v_initial < 0 OR v_active IS NULL OR
     EXISTS (SELECT 1 FROM unnest(ARRAY[v_pack, v_price, v_reorder, v_warning, v_alert, v_initial]) n WHERE n::text IN ('NaN', 'Infinity', '-Infinity')) OR
     v_pack <> round(v_pack, 3) OR v_initial <> round(v_initial, 3) OR v_price <> round(v_price, 2) OR
     (v_unit IN ('item', 'piece') AND (v_pack <> trunc(v_pack) OR v_initial <> trunc(v_initial))) THEN
    RAISE EXCEPTION 'Check product name, SKU, pack size, price, stock counts and thresholds.';
  END IF;
  IF p_product_id IS NOT NULL THEN
    SELECT * INTO v_old FROM public.products WHERE id = p_product_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Inventory product not found.'; END IF;
    IF p_expected_updated_at IS NULL OR v_old.updated_at IS DISTINCT FROM p_expected_updated_at THEN
      RAISE EXCEPTION 'Product changed. Refresh inventory before editing again.' USING ERRCODE = '40001';
    END IF;
    IF v_old.unit_type IS DISTINCT FROM v_unit THEN RAISE EXCEPTION 'Create a new product to change its base unit.'; END IF;
    v_total := v_old.total_units;
    UPDATE public.products SET name = v_name, sku = v_sku, unit_type = v_unit,
      units_per_box = v_pack, purchase_price = v_price, reorder_level = v_reorder,
      warning_threshold = v_warning, alert_threshold = v_alert, is_active = v_active,
      category_id = nullif(p_input->>'category_id', '')::uuid,
      supplier_id = nullif(p_input->>'supplier_id', '')::uuid,
      full_boxes = floor(v_total / v_pack), loose_units = v_total - floor(v_total / v_pack) * v_pack,
      quantity_in_stock = v_total, updated_at = clock_timestamp()
      WHERE id = p_product_id RETURNING * INTO v_product;
  ELSE
    v_total := v_initial;
    INSERT INTO public.products (name, sku, unit_type, units_per_box, purchase_price,
      reorder_level, warning_threshold, alert_threshold, is_active, category_id, supplier_id,
      full_boxes, loose_units, quantity_in_stock)
    VALUES (v_name, v_sku, v_unit, v_pack, v_price, v_reorder, v_warning, v_alert, v_active,
      nullif(p_input->>'category_id', '')::uuid, nullif(p_input->>'supplier_id', '')::uuid,
      floor(v_total / v_pack), v_total - floor(v_total / v_pack) * v_pack, v_total)
    RETURNING * INTO v_product;
    IF v_total > 0 THEN
      INSERT INTO public.inventory_movements (product_id, movement_type, quantity_change,
        previous_quantity, new_quantity, boxes_added, units_added,
        previous_boxes, previous_loose_units, new_boxes, new_loose_units,
        unit_cost, total_cost, reason, created_by)
      VALUES (v_product.id, 'adjustment', v_total, 0, v_total, v_product.full_boxes, v_product.loose_units,
        0, 0, v_product.full_boxes, v_product.loose_units,
        CASE WHEN v_price > 0 THEN v_price / v_pack END,
        CASE WHEN v_price > 0 THEN round(v_total * v_price / v_pack, 2) END, 'Opening stock', auth.uid());
    END IF;
  END IF;
  RETURN v_product;
END;
$$;
REVOKE ALL ON FUNCTION public.mobile_inventory_save_product(jsonb, uuid, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mobile_inventory_save_product(jsonb, uuid, timestamptz) TO authenticated;
