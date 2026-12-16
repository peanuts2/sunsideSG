
/*
 * SunSide SG v3.1
 * Road routing, sunlight exposure and Leaflet map.
 *
 * Requires the existing v2 functions and variables
 * from index.html.
 */

'use strict';

(() => {
    const $ = id => document.getElementById(id);

    const note = $('routeNote');
    const details = $('routeDetails');

    let map = null;
    let layer = null;
    let activeToken = 0;
    let controller = null;

    // ------------------------------------------
    // 1. GEOGRAPHIC HELPERS
    // ------------------------------------------

    function km(a, b) {
        const r = Math.PI / 180;
        const dLat = (b[0] - a[0]) * r;
        const dLon = (b[1] - a[1]) * r;

        const x =
            Math.sin(dLat / 2) ** 2 +
            Math.cos(a[0] * r) *
            Math.cos(b[0] * r) *
            Math.sin(dLon / 2) ** 2;

        return 12742 * Math.asin(
            Math.min(1, Math.sqrt(x))
        );
    }

    function point(stop) {
        const p = stops.get(String(stop.BusStopCode));

        if (!p) return null;

        const lat = Number(p.Latitude);
        const lon = Number(p.Longitude);

        if (!Number.isFinite(lat) ||
            !Number.isFinite(lon)) {
            return null;
        }

        return [lat, lon];
    }

    function angle(a, b) {
        return bearing(
            { Latitude: a[0], Longitude: a[1] },
            { Latitude: b[0], Longitude: b[1] }
        );
    }

    function makeLeg(a, b, coords, source, warnings = []) {
        let length = 0;

        for (let i = 1; i < coords.length; i++) {
            length += km(coords[i - 1], coords[i]);
        }

        return {
            a,
            b,
            coords,
            source,
            warnings,
            length
        };
    }

    function fallback(a, b, reason) {
        return makeLeg(
            a,
            b,
            [a, b],
            'straight',
            [reason || 'Road routing unavailable']
        );
    }

    // ------------------------------------------
    // 2. LEAFLET MAP
    // ------------------------------------------

    function initializeMap() {
        if (map) return;

        map = L.map('routeMap', {
            scrollWheelZoom: false
        }).setView([1.3521, 103.8198], 11);

        L.tileLayer(
            'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
            {
                maxZoom: 19,
                attribution:
                    '&copy; OpenStreetMap contributors'
            }
        ).addTo(map);

        layer = L.layerGroup().addTo(map);
    }

    // ------------------------------------------
    // 3. OSRM ROAD ROUTING
    // ------------------------------------------

    async function fetchRoad(points, signal) {
        const coordinates = points
            .map(p => `${p[1]},${p[0]}`)
            .join(';');

        const url =
            'https://router.project-osrm.org/route/v1/driving/' +
            coordinates +
            '?overview=false&geometries=geojson&steps=true';

        const response = await fetch(url, { signal });

        if (!response.ok) {
            throw new Error(
                `OSRM HTTP ${response.status}`
            );
        }

        const json = await response.json();

        if (
            json.code !== 'Ok' ||
            !json.routes?.[0] ||
            !json.waypoints
        ) {
            throw new Error('No road route found');
        }

        const osrmLegs = json.routes[0].legs || [];

        if (osrmLegs.length !== points.length - 1) {
            throw new Error(
                'Unexpected number of road legs'
            );
        }

        return osrmLegs.map((leg, i) => {
            const a = points[i];
            const b = points[i + 1];

            const path = [];

            for (const step of leg.steps || []) {
                for (
                    const c of
                    step.geometry?.coordinates || []
                ) {
                    // OSRM: longitude, latitude
                    // Leaflet: latitude, longitude
                    const p = [c[1], c[0]];

                    if (
                        !path.length ||
                        km(path[path.length - 1], p) >
                            0.0001
                    ) {
                        path.push(p);
                    }
                }
            }

            if (path.length < 2) {
                throw new Error(
                    'OSRM returned incomplete geometry'
                );
            }

            const snapA = [
                json.waypoints[i].location[1],
                json.waypoints[i].location[0]
            ];

            const snapB = [
                json.waypoints[i + 1].location[1],
                json.waypoints[i + 1].location[0]
            ];

            const direct = km(a, b);
            const road = leg.distance / 1000;

            const warnings = [];

            if (
                road / Math.max(direct, 0.08) > 3.5
            ) {
                warnings.push(
                    'Road detour exceeds 3.5× ' +
                    'straight-line distance'
                );
            }

            if (km(a, snapA) > 0.12) {
                warnings.push(
                    `Boarding stop is ${
                        Math.round(km(a, snapA) * 1000)
                    } m from matched road`
                );
            }

            if (km(b, snapB) > 0.12) {
                warnings.push(
                    `Alighting stop is ${
                        Math.round(km(b, snapB) * 1000)
                    } m from matched road`
                );
            }

            if (road > 12) {
                warnings.push(
                    'Road leg exceeds 12 km'
                );
            }

            return {
                ...makeLeg(
                    a,
                    b,
                    [a, ...path, b],
                    'road',
                    warnings
                ),
                length: road
            };
        });
    }

    // ------------------------------------------
    // 4. SUNLIGHT EXPOSURE
    // ------------------------------------------

    function evaluate(legs, rows, start) {
        let left = 0;
        let right = 0;
        let elapsed = 0;
        let valid = 0;
        let unverified = 0;

        const features = [];

        legs.forEach((leg, i) => {
            const minutes = segmentMinutes(
                rows[i],
                rows[i + 1],
                leg.length
            );

            if (leg.warnings.length) {
                unverified++;
            }

            const sections = [];
            let totalLength = 0;

            for (
                let j = 1;
                j < leg.coords.length;
                j++
            ) {
                const a = leg.coords[j - 1];
                const b = leg.coords[j];

                const d = km(a, b);

                if (d > 0.003) {
                    sections.push({ a, b, d });
                    totalLength += d;
                }
            }

            let used = 0;

            for (const s of sections) {
                if (totalLength <= 0) continue;

                const mins =
                    minutes * s.d / totalLength;

                const when = new Date(
                    start.getTime() +
                    (elapsed + used + mins / 2) * 60000
                );

                const sun = sunPosition(
                    when,
                    (s.a[0] + s.b[0]) / 2,
                    (s.a[1] + s.b[1]) / 2
                );

                let exposed = 'none';

                if (sun.elevation > 0) {
                    const relative =
                        (sun.azimuth -
                            angle(s.a, s.b)) *
                        Math.PI / 180;

                    const projection =
                        Math.cos(
                            sun.elevation * Math.PI / 180
                        ) * Math.sin(relative);

                    right +=
                        mins * Math.max(0, projection);

                    left +=
                        mins * Math.max(0, -projection);

                    if (projection > 0.08) {
                        exposed = 'right';
                    } else if (projection < -0.08) {
                        exposed = 'left';
                    }
                }

                features.push({
                    ...s,
                    exposed,
                    warning: leg.warnings.length > 0,
                    legIndex: i
                });

                used += mins;
                valid++;
            }

            elapsed += minutes;
        });

        return {
            left,
            right,
            elapsed,
            valid,
            unverified,
            features
        };
    }

    // ------------------------------------------
    // 5. ROUTE DIAGNOSTICS
    // ------------------------------------------

    function stopLabel(row) {
        const p = stops.get(
            String(row.BusStopCode)
        );

        return (
            `${row.BusStopCode} — ` +
            (p?.Description || 'Unnamed stop')
        );
    }

    function showWarnings(legs, rows) {
        let panel = $('routeWarnings');

        if (!panel) {
            panel = document.createElement('div');
            panel.id = 'routeWarnings';

            panel.style.cssText = `
                margin: 12px 0;
                padding: 12px;
                background: #fff7ed;
                color: #422006;
                border: 1px solid #fed7aa;
                border-radius: 10px;
                font-size: 14px;
                line-height: 1.6;
            `;

            // Place diagnostics below the map.
            $('routeMap').insertAdjacentElement(
                'afterend',
                panel
            );
        }

        panel.replaceChildren();

        const bad = legs
            .map((leg, i) => ({ leg, i }))
            .filter(item => item.leg.warnings.length);

        if (!bad.length) {
            panel.hidden = true;
            return;
        }

        panel.hidden = false;

        const title = document.createElement('strong');

        title.textContent =
            `${bad.length} segment(s) need review:`;

        panel.append(title);

        const list = document.createElement('ol');

        for (const { leg, i } of bad) {
            const li = document.createElement('li');

            const name = document.createElement('strong');

            name.textContent =
                `${stopLabel(rows[i])} → ` +
                `${stopLabel(rows[i + 1])}`;

            li.append(
                name,
                document.createElement('br'),
                document.createTextNode(
                    leg.warnings.join('; ')
                )
            );

            li.style.cursor = 'pointer';
            li.style.marginTop = '8px';
            li.title = 'Click to zoom to segment';

            // Keyboard accessibility
            li.tabIndex = 0;
            li.setAttribute('role', 'button');

            const zoomToSegment = () => {
                if (!map) return;

                map.invalidateSize();

                map.fitBounds(
                    L.latLngBounds(leg.coords),
                    {
                        padding: [40, 40],
                        maxZoom: 17
                    }
                );
            };

            li.addEventListener(
                'click',
                zoomToSegment
            );

            li.addEventListener('keydown', e => {
                if (
                    e.key === 'Enter' ||
                    e.key === ' '
                ) {
                    e.preventDefault();
                    zoomToSegment();
                }
            });

            list.append(li);
        }

        panel.append(list);

        console.log(
            'Route diagnostics:',
            bad.map(({ leg, i }) => ({
                from: stopLabel(rows[i]),
                to: stopLabel(rows[i + 1]),
                warnings: leg.warnings
            }))
        );
    }

    // ------------------------------------------
    // 6. DRAW ROUTE
    // ------------------------------------------

    function draw(legs, calc, rows) {
        initializeMap();
        layer.clearLayers();

        const colors = {
            left: '#e98a28',
            right: '#387bd1',
            none: '#8494a3'
        };

        for (const s of calc.features) {
            L.polyline(
                [s.a, s.b],
                {
                    color: colors[s.exposed],
                    weight: 5,
                    opacity: s.warning ? 0.55 : 0.9,
                    dashArray:
                        s.warning ? '7 6' : undefined
                }
            ).addTo(layer);
        }

        const a = point(rows[0]);
        const b = point(rows[rows.length - 1]);

        if (a) {
            L.circleMarker(a, {
                radius: 7,
                color: '#137c62',
                fillOpacity: 1
            })
            .bindPopup('Boarding stop')
            .addTo(layer);
        }

        if (b) {
            L.circleMarker(b, {
                radius: 7,
                color: '#b73945',
                fillOpacity: 1
            })
            .bindPopup('Alighting stop')
            .addTo(layer);
        }

        const bounds = L.latLngBounds(
            legs.flatMap(leg => leg.coords)
        );

        requestAnimationFrame(() => {
            map.invalidateSize();

            if (bounds.isValid()) {
                map.fitBounds(bounds, {
                    padding: [30, 30],
                    maxZoom: 16,
                    animate: false
                });
            }
        });
    }

    // ------------------------------------------
    // 7. CALCULATION BUTTON
    // ------------------------------------------

    // Remove the original v2 click listener.
    const original = $('calculate');

    original.replaceWith(
        original.cloneNode(true)
    );

    const calculate = $('calculate');

    calculate.addEventListener(
        'click',
        async () => {
            const token = ++activeToken;

            const i = Number(board.value);
            const j = Number(alight.value);
            const start = sgDate(departure.value);

            if (
                !start ||
                !currentRoute.length ||
                board.value === '' ||
                alight.value === '' ||
                j <= i
            ) {
                status(
                    'Choose valid stops and departure time.',
                    true
                );
                return;
            }

            const rows = currentRoute.slice(
                i,
                j + 1
            );

            const points = rows.map(point);

            if (points.some(p => !p)) {
                status(
                    'Missing bus stop coordinates.',
                    true
                );
                return;
            }

            if (controller) {
                controller.abort();
            }

            controller = new AbortController();

            calculate.disabled = true;
            details.hidden = false;
            result.hidden = true;

            note.textContent =
                'Calculating road route…';

            let legs;
            let method = 'road';

            try {
                if (points.length > 35) {
                    throw new Error(
                        'More than 35 stops: ' +
                        'demo routing limit'
                    );
                }

                const timeout = setTimeout(
                    () => controller.abort(),
                    12000
                );

                try {
                    legs = await fetchRoad(
                        points,
                        controller.signal
                    );
                } finally {
                    clearTimeout(timeout);
                }

            } catch (err) {
                if (token !== activeToken) return;

                method = 'fallback';

                legs = points
                    .slice(0, -1)
                    .map((p, k) =>
                        fallback(
                            p,
                            points[k + 1],
                            err.message
                        )
                    );
            }

            if (token !== activeToken) return;

            try {
                const calc = evaluate(
                    legs,
                    rows,
                    start
                );

                draw(legs, calc, rows);
                showWarnings(legs, rows);

                const total =
                    calc.left + calc.right;

                const lp = total
                    ? Math.round(
                        calc.left / total * 100
                    )
                    : 0;

                const rp = total
                    ? 100 - lp
                    : 0;

                const near =
                    total < 0.05 ||
                    (
                        total > 0 &&
                        Math.abs(
                            calc.left - calc.right
                        ) / total < 0.12
                    );

                const choice = near
                    ? 'EITHER SIDE'
                    : calc.left < calc.right
                        ? 'LEFT'
                        : 'RIGHT';

                const confidence =
                    method === 'fallback'
                        ? 'LOW — straight-line fallback'
                        : calc.unverified
                            ? 'REVIEW NEEDED'
                            : 'PROVISIONAL';

                result.innerHTML = `
                    <div class="small">
                        RECOMMENDED SIDE
                    </div>

                    <h2>${choice}</h2>

                    <p>
                        Estimated lower
                        side-window exposure:
                        ${choice.toLowerCase()}.
                    </p>

                    <div class="stats">
                        <div class="stat">
                            Left exposure share
                            <strong>${lp}%</strong>
                        </div>

                        <div class="stat">
                            Right exposure share
                            <strong>${rp}%</strong>
                        </div>
                    </div>

                    <div class="bar">
                        <div class="fill"
                             style="width:${lp}%">
                        </div>
                    </div>

                    <p class="small">
                        Estimated duration:
                        ${Math.round(calc.elapsed)} minutes
                        · ${calc.valid} evaluated pieces
                        · ${calc.unverified} questionable legs
                    </p>

                    <p class="small">
                        <strong>
                            Route confidence:
                            ${escapeHTML(confidence)}
                        </strong>
                    </p>

                    <p class="small">
                        Road routing is not verified
                        against actual bus paths.
                    </p>
                `;

                result.hidden = false;

                note.textContent =
                    method === 'fallback'
                        ? 'OSRM unavailable; using straight lines.'
                        : calc.unverified
                            ? `${calc.unverified} leg(s) need review.`
                            : 'Road route calculated.';

            } catch (err) {
                console.error(err);

                status(
                    `Calculation error: ${err.message}`,
                    true
                );

                note.textContent =
                    'Unable to display the route.';

            } finally {
                if (token === activeToken) {
                    calculate.disabled = false;
                }
            }
        }
    );

    // ------------------------------------------
    // 8. RESET WHEN INPUTS CHANGE
    // ------------------------------------------

    [
        service,
        direction,
        board,
        alight,
        departure
    ].forEach(el => {
        el.addEventListener('change', () => {
            activeToken++;

            if (controller) {
                controller.abort();
            }

            calculate.disabled = false;

            if (layer) {
                layer.clearLayers();
            }

            const panel = $('routeWarnings');

            if (panel) {
                panel.hidden = true;
            }

            details.hidden = true;
            result.hidden = true;
        });
    });

})();
