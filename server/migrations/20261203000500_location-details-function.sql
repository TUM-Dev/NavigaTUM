-- Builds the `/api/locations/{id}` document from the plain location tables, in the shape the
-- `api_data.json` blob had after the server split it by language. The route deserialises it into
-- `LocationDetailsResponse` as before, so the response stays the same.
--
-- Fields the response struct does not read are left out. NULL fields are stripped, since several
-- response fields may be absent but must not be null.

CREATE FUNCTION location_localised(lang TEXT, value_de TEXT, value_en TEXT) RETURNS TEXT
    LANGUAGE sql
    IMMUTABLE
    PARALLEL SAFE
RETURN CASE lang WHEN 'de' THEN value_de WHEN 'en' THEN value_en END;

-- `lang` is `de` or `en`; anything else returns NULL.
CREATE FUNCTION location_details(location_key TEXT, lang TEXT) RETURNS JSONB
    LANGUAGE sql
    STABLE
    PARALLEL SAFE
BEGIN ATOMIC
WITH loc AS (SELECT key, type, name, type_common_name, lat, lon, coordinate_source, coordinate_accuracy, calendar_url, comment
             FROM de
             WHERE key = location_key
               AND lang = 'de'
             UNION ALL
             SELECT key, type, name, type_common_name, lat, lon, coordinate_source, coordinate_accuracy, calendar_url, comment
             FROM en
             WHERE key = location_key
               AND lang = 'en')
SELECT jsonb_strip_nulls(jsonb_build_object(
        'id', loc.key,
        'type', loc.type,
        'type_common_name', loc.type_common_name,
        'name', loc.name,
        'aliases', COALESCE((SELECT jsonb_agg(a.alias ORDER BY a.position)
                             FROM location_aliases a
                             WHERE a.key = loc.key), '[]'),
        'parents', COALESCE((SELECT jsonb_agg(p.id ORDER BY p.position)
                             FROM location_parents p
                             WHERE p.key = loc.key), '[]'),
        'parent_names', COALESCE((SELECT jsonb_agg(location_localised(lang, p.name_de, p.name_en) ORDER BY p.position)
                                  FROM location_parents p
                                  WHERE p.key = loc.key), '[]'),
        'parent_types', COALESCE((SELECT jsonb_agg(p.type ORDER BY p.position)
                                  FROM location_parents p
                                  WHERE p.key = loc.key), '[]'),
        'props', jsonb_build_object(
                'operator', CASE
                                WHEN d.operator_id IS NOT NULL THEN jsonb_build_object(
                                        'id', d.operator_id,
                                        'url', d.operator_url,
                                        'code', d.operator_code,
                                        'name', location_localised(lang, d.operator_name_de, d.operator_name_en)) END,
                'computed', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                                                       'name', location_localised(lang, c.name_de, c.name_en),
                                                       'text', location_localised(lang, c.text_de, c.text_en))
                                                       ORDER BY c.position)
                                      FROM location_computed_props c
                                      WHERE c.key = loc.key), '[]'),
                'links', (SELECT jsonb_agg(jsonb_build_object(
                                           'text', location_localised(lang, l.text_de, l.text_en),
                                           'url', location_localised(lang, l.url_de, l.url_en))
                                           ORDER BY l.position)
                          FROM location_links l
                          WHERE l.key = loc.key),
                'comment', loc.comment,
                'calendar_url', loc.calendar_url,
                'floors', (SELECT jsonb_agg(jsonb_build_object(
                                            'id', f.id,
                                            'floor', f.floor,
                                            'name', location_localised(lang, f.name_de, f.name_en),
                                            'tumonline', f.tumonline,
                                            'type', f.type)
                                            ORDER BY f.position)
                           FROM location_floors f
                           WHERE f.key = loc.key),
                'iris_coverage_building_ids', (SELECT jsonb_agg(i.building_id ORDER BY i.position)
                                               FROM location_iris_coverage i
                                               WHERE i.key = loc.key)),
        'imgs', CASE
                    WHEN d.has_imgs THEN COALESCE((SELECT jsonb_agg(jsonb_build_object(
                                                                    'name', i.name,
                                                                    'author', jsonb_build_object('text', i.author_text, 'url', i.author_url),
                                                                    'license', jsonb_build_object('text', i.license_text, 'url', i.license_url))
                                                                    ORDER BY i.position)
                                                   FROM location_imgs i
                                                   WHERE i.key = loc.key), '[]') END,
        'ranking_factors', jsonb_build_object(
                'rank_combined', d.rank_combined,
                'rank_type', d.rank_type,
                'rank_usage', d.rank_usage,
                'rank_boost', d.rank_boost,
                'rank_custom', d.rank_custom),
        'sources', jsonb_build_object(
                'patched', d.sources_patched,
                'base', COALESCE((SELECT jsonb_agg(jsonb_build_object('name', s.name, 'url', s.url) ORDER BY s.position)
                                  FROM location_sources s
                                  WHERE s.key = loc.key), '[]')),
        'coords', jsonb_build_object(
                'lat', loc.lat,
                'lon', loc.lon,
                'source', loc.coordinate_source,
                'accuracy', loc.coordinate_accuracy),
        'maps', jsonb_build_object('default', d.maps_default),
        'sections', jsonb_build_object(
                'buildings_overview', CASE
                                          WHEN d.buildings_overview_n_visible IS NOT NULL THEN jsonb_build_object(
                                                  'n_visible', d.buildings_overview_n_visible,
                                                  'entries', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                                                                                        'id', b.id,
                                                                                        'type', b.type,
                                                                                        'name', b.name,
                                                                                        'subtext', location_localised(lang, b.subtext_de, b.subtext_en),
                                                                                        'thumb', b.thumb)
                                                                                        ORDER BY b.position)
                                                                       FROM location_buildings_overview b
                                                                       WHERE b.key = loc.key), '[]')) END,
                'rooms_overview', CASE
                                      WHEN d.has_rooms_overview THEN jsonb_build_object(
                                              'usages', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                                                                                   'name', location_localised(lang, u.name_de, u.name_en),
                                                                                   'count', u.count,
                                                                                   'children', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', ch.id, 'name', ch.name)
                                                                                                                          ORDER BY ch.position)
                                                                                                         FROM location_rooms_overview_children ch
                                                                                                         WHERE ch.key = u.key
                                                                                                           AND ch.usage_position = u.position), '[]'))
                                                                                   ORDER BY u.position)
                                                                  FROM location_rooms_overview_usages u
                                                                  WHERE u.key = loc.key), '[]')) END),
        'opening_hours', (SELECT jsonb_build_object(
                                         'osm', o.osm,
                                         'source_url', o.source_url,
                                         'last_update', o.last_update,
                                         'valid_from', o.valid_from,
                                         'valid_until', o.valid_until,
                                         'service', o.service)
                          FROM location_opening_hours o
                          WHERE o.key = loc.key),
        'mensa_canteen_id', d.mensa_canteen_id))
FROM loc
         JOIN location_details d ON d.key = loc.key;
END;
