-- Filled by the server from OpenStreetMap; `location_floors` holds only the columns of its parquet.
CREATE TABLE location_floor_levels
(
    key      TEXT NOT NULL,
    position INTEGER NOT NULL,
    level    REAL NOT NULL,
    PRIMARY KEY (key, position),
    FOREIGN KEY (key, position) REFERENCES location_floors (key, position) ON DELETE CASCADE
);

-- `lang` is `de` or `en`; anything else returns NULL.
CREATE OR REPLACE FUNCTION location_details(location_key TEXT, lang TEXT) RETURNS JSONB
    LANGUAGE sql
    STABLE
    PARALLEL SAFE
BEGIN ATOMIC
WITH loc AS (SELECT key, type, name, type_common_name, lat, lon, coordinate_source, coordinate_accuracy, calendar_url, comment, operator_id
             FROM de
             WHERE key = location_key
               AND lang = 'de'
             UNION ALL
             SELECT key, type, name, type_common_name, lat, lon, coordinate_source, coordinate_accuracy, calendar_url, comment, operator_id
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
                             FROM parents p
                             WHERE p.key = loc.key), '[]'),
        'parent_names', COALESCE((SELECT jsonb_agg(location_localised(lang, p.name, p.name_en) ORDER BY p.position)
                                  FROM parents p
                                  WHERE p.key = loc.key), '[]'),
        'parent_types', COALESCE((SELECT jsonb_agg(p.type ORDER BY p.position)
                                  FROM parents p
                                  WHERE p.key = loc.key), '[]'),
        'props', jsonb_build_object(
                'operator', (SELECT jsonb_build_object('id', o.id, 'url', o.url, 'code', o.code, 'name', o.name)
                             FROM (SELECT *, 'de' AS lang FROM operators_de UNION ALL SELECT *, 'en' FROM operators_en) o
                             WHERE o.id = loc.operator_id
                               AND o.lang = location_details.lang),
                'computed', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                                                       'name', location_localised(lang, c.name_de, c.name_en),
                                                       'text', location_localised(lang, c.text_de, c.text_en))
                                                       ORDER BY c.position)
                                      FROM location_computed_props c
                                      WHERE c.key = loc.key), '[]'),
                'links', (SELECT jsonb_agg(jsonb_build_object('text', u.text, 'url', u.url) ORDER BY u.position)
                          FROM (SELECT *, 'de' AS lang FROM urls_de UNION ALL SELECT *, 'en' FROM urls_en) u
                          WHERE u.key = loc.key
                            AND u.lang = location_details.lang),
                'comment', loc.comment,
                'calendar_url', loc.calendar_url,
                'floors', (SELECT jsonb_agg(jsonb_build_object(
                                            'id', f.id,
                                            'level', (SELECT l.level
                                                      FROM location_floor_levels l
                                                      WHERE l.key = f.key
                                                        AND l.position = f.position),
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
                                                   FROM location_images i
                                                   WHERE i.key = loc.key), '[]') END,
        'ranking_factors', (SELECT jsonb_build_object(
                                           'rank_combined', r.rank_combined,
                                           'rank_type', r.rank_type,
                                           'rank_usage', r.rank_usage,
                                           'rank_boost', r.rank_boost,
                                           'rank_custom', r.rank_custom)
                            FROM ranking_factors r
                            WHERE r.id = loc.key),
        'sources', jsonb_build_object(
                -- Every source row of an entry holds the same `patched`.
                'patched', (SELECT s.patched FROM sources s WHERE s.key = loc.key ORDER BY s.position LIMIT 1),
                'base', COALESCE((SELECT jsonb_agg(jsonb_build_object('name', s.name, 'url', s.url) ORDER BY s.position)
                                  FROM sources s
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
