
/*
 * SunSide SG v3.4
 * Bus route sunlight calculator
 *
 * Features:
 * - OSRM road routing
 * - Leaflet map
 * - Clear-sky and weather-aware calculations
 * - Open-Meteo forecast integration
 * - Journey exposure timeline
 * - Route diagnostics
 *
 * Requires the existing v2 script in index.html.
 */

'use strict';

(() => {
    const $ = id => document.getElementById(id);

    const COLORS = {
        left: '#e98a28',
        right: '#387bd1',
        none: '#8494a3'
    };

    const OSRM_URL =
        'https://router.project-osrm.org/route/v1/driving/';

    const WEATHER_URL =
        'https://api.open-meteo.com/v1/forecast';

    const note = $('routeNote');
    const details = $('routeDetails');

    let map = null;
    let layer = null;
    let controller = null;
    let activeToken = 0;

    // ==========================================
    // 1. WEATHER SELECTOR
    // ==========================================

    function createWeatherSelector() {
        let select = $('weatherMode');

        if (select) return select;

        const container = document.createElement('div');
        container.id = 'weatherControls';

        container.style.cssText = `
            margin:16px 0;
            padding:14px;
            background:#f8fafc;
            border:1px solid #dbe4ea;
            border-radius:10px;
        `;

        const label = document.createElement('label');
        label.htmlFor = 'weatherMode';
        label.textContent = 'Sunlight calculation mode';
        label.style.fontWeight = '600';

        select = document.createElement('select');
        select.id = 'weatherMode';

        select.style.cssText = `
            display:block;
            width:100%;
            margin-top:8px;
            padding:10px;
            background:white;
            color:#183247;
            border:1px solid #cbd5e1;
            border-radius:8px;
        `;

        select.add(new Option('Clear sky', 'clear'));
        select.add(
            new Option('Weather-aware forecast', 'weather')
        );

        const description = document.createElement('p');

        description.textContent =
            'Weather-aware mode uses forecast solar radiation.';

        description.style.cssText = `
            margin:8px 0 0;
            font-size:12px;
            color:#64748b;
        `;

        container.append(label, select, description);

        $('calculate').insertAdjacentElement(
            'beforebegin',
            container
        );

        return select;
    }

    const weatherMode = createWeatherSelector();

    // Remove the original v2 calculation listener.
    const oldButton = $('calculate');
    const calculate = oldButton.cloneNode(true);

    oldButton.replaceWith(calculate);

    // ==========================================
    // 2. GEOGRAPHIC HELPERS
    // ==========================================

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

        return Number.isFinite(lat) &&
               Number.isFinite(lon)
            ? [lat, lon]
            : null;
    }

    function angle(a, b) {
        return bearing(
            { Latitude: a[0], Longitude: a[1] },
            { Latitude: b[0], Longitude: b[1] }
        );
    }

    function stopLabel(row) {
        const p = stops.get(String(row.BusStopCode));

        return `${row.BusStopCode} — ${
            p?.Description || 'Unnamed stop'
        }`;
    }

    function formatTime(date) {
        return date.toLocaleTimeString('en-SG', {
            hour: 'numeric',
            minute: '2-digit',
            hour12: true,
            timeZone: 'Asia/Singapore'
        });
    }

    function clamp(value, min = 0, max = 1) {
        return Math.max(min, Math.min(max, value));
    }

    // ==========================================
    // 3. LEAFLET MAP
    // ==========================================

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

    function zoomTo(coords) {
        if (!map || coords.length < 2) return;

        const bounds = L.latLngBounds(coords);

        if (!bounds.isValid()) return;

        map.invalidateSize();

        map.fitBounds(bounds, {
            padding: [40, 40],
            maxZoom: 17,
            animate: false
        });
    }

    // ==========================================
    // 4. ROAD ROUTING
    // ==========================================

    function createLeg(
        a,
        b,
        coords,
        warnings = [],
        source = 'road'
    ) {
        const length = coords.slice(1).reduce(
            (sum, p, i) => sum + km(coords[i], p),
            0
        );

        return {
            a,
            b,
            coords,
            displayCoords: [a, ...coords, b],
            warnings,
            source,
            length
        };
    }

    function fallback(a, b, reason) {
        return {
            a,
            b,
            coords: [a, b],
            displayCoords: [a, b],
            warnings: [reason || 'Routing unavailable'],
            source: 'straight',
            length: km(a, b)
        };
    }

    async function fetchRoad(points, signal) {
        const coordinates = points
            .map(p => `${p[1]},${p[0]}`)
            .join(';');

        const url =
            OSRM_URL + coordinates +
            '?overview=false&geometries=geojson&steps=true';

        const response = await fetch(url, { signal });

        if (!response.ok) {
            throw new Error(`OSRM HTTP ${response.status}`);
        }

        const json = await response.json();

        if (
            json.code !== 'Ok' ||
            !json.routes?.[0] ||
            !json.waypoints
        ) {
            throw new Error('No road route found');
        }

        const osrmLegs = json.routes[0].legs;

        if (osrmLegs.length !== points.length - 1) {
            throw new Error('Unexpected road leg count');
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
                    'Incomplete road geometry'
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

            if (road / Math.max(direct, 0.08) > 3.5) {
                warnings.push(
                    'Road detour exceeds 3.5× direct distance'
                );
            }

            if (km(a, snapA) > 0.12) {
                warnings.push(
                    'Start stop is far from matched road'
                );
            }

            if (km(b, snapB) > 0.12) {
                warnings.push(
                    'End stop is far from matched road'
                );
            }

            if (road > 12) {
                warnings.push('Road leg exceeds 12 km');
            }

            const result = createLeg(
                a, b, path, warnings
            );

            result.length = road;

            return result;
        });
    }

    // ==========================================
    // 5. WEATHER FORECAST
    // ==========================================

    function singaporeHour(date) {
        const parts = new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Asia/Singapore',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            hourCycle: 'h23'
        }).formatToParts(date);

        const get = type =>
            parts.find(p => p.type === type)?.value;

        return (
            `${get('year')}-${get('month')}-` +
            `${get('day')}T${get('hour')}:00`
        );
    }

    async function fetchWeather(signal) {
        const url = new URL(WEATHER_URL);

        url.searchParams.set('latitude', '1.3521');
        url.searchParams.set('longitude', '103.8198');

        url.searchParams.set(
            'hourly',
            'cloud_cover,direct_normal_irradiance'
        );

        url.searchParams.set(
            'timezone',
            'Asia/Singapore'
        );

        url.searchParams.set('forecast_days', '16');

        const response = await fetch(url, { signal });

        if (!response.ok) {
            throw new Error(
                `Weather HTTP ${response.status}`
            );
        }

        const data = await response.json();
        const hourly = data.hourly;

        if (
            !hourly?.time ||
            !hourly?.cloud_cover ||
            !hourly?.direct_normal_irradiance
        ) {
            throw new Error('Incomplete weather data');
        }

        const forecast = new Map();

        hourly.time.forEach((time, i) => {
            const cloud = hourly.cloud_cover[i];
            const dni = hourly.direct_normal_irradiance[i];

            if (
                Number.isFinite(cloud) &&
                Number.isFinite(dni)
            ) {
                forecast.set(time, { cloud, dni });
            }
        });

        return forecast;
    }

    function weatherAt(date, forecast) {
        return forecast?.get(singaporeHour(date)) || null;
    }

    function hasWeatherCoverage(
        forecast,
        start,
        minutes
    ) {
        if (!forecast) return false;

        for (
            let elapsed = 0;
            elapsed <= minutes;
            elapsed += 15
        ) {
            const date = new Date(
                start.getTime() + elapsed * 60000
            );

            if (!weatherAt(date, forecast)) {
                return false;
            }
        }

        const end = new Date(
            start.getTime() + minutes * 60000
        );

        return !!weatherAt(end, forecast);
    }

    // ==========================================
    // 6. SUNLIGHT CALCULATION
    // ==========================================

    function evaluate(
        legs,
        rows,
        start,
        forecast = null
    ) {
        let left = 0;
        let right = 0;
        let elapsed = 0;
        let valid = 0;
        let unverified = 0;

        let cloudTotal = 0;
        let dniTotal = 0;
        let weatherMinutes = 0;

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

            for (let j = 1; j < leg.coords.length; j++) {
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

                const weather = weatherAt(
                    when,
                    forecast
                );

                if (forecast && !weather) {
                    throw new Error(
                        'Missing weather data for journey'
                    );
                }

                const intensity = weather
                    ? clamp(weather.dni / 900)
                    : 1;

                let exposed = 'none';

                if (sun.elevation > 0) {
                    const relative =
                        (sun.azimuth -
                            angle(s.a, s.b)) *
                        Math.PI / 180;

                    const geometry =
                        Math.cos(
                            sun.elevation * Math.PI / 180
                        ) * Math.sin(relative);

                    const weighted =
                        geometry * intensity;

                    right += mins * Math.max(0, weighted);
                    left += mins * Math.max(0, -weighted);

                    // Map colour reflects sun direction,
                    // independent of cloud cover.
                    if (geometry > 0.08) {
                        exposed = 'right';
                    } else if (geometry < -0.08) {
                        exposed = 'left';
                    }
                }

                if (weather) {
                    cloudTotal += weather.cloud * mins;
                    dniTotal += weather.dni * mins;
                    weatherMinutes += mins;
                }

                features.push({
                    ...s,
                    exposed,
                    intensity,
                    warning: leg.warnings.length > 0,
                    legIndex: i,
                    timeStart: elapsed + used,
                    timeEnd: elapsed + used + mins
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
            features,
            avgCloud: weatherMinutes
                ? cloudTotal / weatherMinutes
                : null,
            avgDni: weatherMinutes
                ? dniTotal / weatherMinutes
                : null
        };
    }

    // ==========================================
    // 7. ROUTE WARNINGS
    // ==========================================

    function showWarnings(legs, rows) {
        let panel = $('routeWarnings');

        if (!panel) {
            panel = document.createElement('div');
            panel.id = 'routeWarnings';

            panel.style.cssText = `
                margin:12px 0;
                padding:14px;
                background:#fff7ed;
                color:#422006;
                border:1px solid #fed7aa;
                border-radius:10px;
            `;

            $('routeMap').insertAdjacentElement(
                'afterend',
                panel
            );
        }

        panel.replaceChildren();

        const bad = legs
            .map((leg, i) => ({ leg, i }))
            .filter(x => x.leg.warnings.length);

        if (!bad.length) {
            panel.hidden = true;
            return;
        }

        panel.hidden = false;

        const heading = document.createElement('strong');
        heading.textContent =
            `${bad.length} segment(s) need review`;

        panel.append(heading);

        const list = document.createElement('ol');

        for (const { leg, i } of bad) {
            const li = document.createElement('li');

            const button = document.createElement('button');
            button.type = 'button';

            button.style.cssText = `
                display:block;
                width:100%;
                text-align:left;
                margin:8px 0;
                padding:10px;
                background:white;
                color:#422006;
                border:1px solid #fed7aa;
                border-radius:8px;
                cursor:pointer;
            `;

            button.textContent =
                `${stopLabel(rows[i])} → ` +
                `${stopLabel(rows[i + 1])}: ` +
                leg.warnings.join('; ');

            button.addEventListener('click', () => {
                zoomTo(leg.displayCoords);
            });

            li.append(button);
            list.append(li);
        }

        panel.append(list);
    }

    // ==========================================
    // 8. JOURNEY EXPOSURE TIMELINE
    // ==========================================

    function showTimeline(calc, start, rows) {
        let panel = $('exposureTimeline');

        if (!panel) {
            panel = document.createElement('section');
            panel.id = 'exposureTimeline';

            panel.style.cssText = `
                margin:20px 0;
                padding:18px;
                background:#f8fafc;
                color:#183247;
                border:1px solid #dbe4ea;
                border-radius:12px;
            `;

            ($('routeWarnings') || $('routeMap'))
                .insertAdjacentElement('afterend', panel);
        }

        panel.replaceChildren();
        panel.hidden = false;

        const heading = document.createElement('h3');
        heading.textContent = 'Journey sunlight timeline';

        const description = document.createElement('p');
        description.textContent =
            'Select a section to zoom to it on the map.';

        panel.append(heading, description);

        const groups = [];

        for (const feature of calc.features) {
            const previous = groups[groups.length - 1];

            if (
                previous &&
                previous.exposed === feature.exposed &&
                previous.legIndex === feature.legIndex &&
                previous.warning === feature.warning
            ) {
                previous.end = feature.timeEnd;
                previous.coords.push(feature.b);
            } else {
                groups.push({
                    exposed: feature.exposed,
                    warning: feature.warning,
                    legIndex: feature.legIndex,
                    start: feature.timeStart,
                    end: feature.timeEnd,
                    coords: [feature.a, feature.b]
                });
            }
        }

        if (!groups.length || calc.elapsed <= 0) {
            panel.append(
                document.createTextNode(
                    'No timeline data available.'
                )
            );
            return;
        }

        const bar = document.createElement('div');

        bar.style.cssText = `
            display:flex;
            width:100%;
            height:34px;
            overflow:hidden;
            border-radius:8px;
            background:#e2e8f0;
        `;

        const info = document.createElement('p');

        info.style.cssText = `
            margin:14px 0 0;
            padding:10px;
            background:white;
            border-radius:8px;
            font-size:13px;
        `;

        info.textContent =
            'Select a timeline section for details.';

        for (const group of groups) {
            const duration = group.end - group.start;

            if (duration <= 0) continue;

            const segment = document.createElement('button');
            segment.type = 'button';

            segment.style.cssText = `
                flex:0 0 ${
                    duration / calc.elapsed * 100
                }%;
                width:auto;
                height:34px;
                min-width:0;
                padding:0;
                margin:0;
                border:0;
                border-radius:0;
                appearance:none;
                background:${COLORS[group.exposed]};
                cursor:pointer;
            `;

            if (group.warning) {
                segment.style.outline =
                    '2px dashed rgba(0,0,0,.5)';
                segment.style.outlineOffset = '-2px';
            }

            const from = rows[group.legIndex];
            const to = rows[group.legIndex + 1];

            const startTime = new Date(
                start.getTime() + group.start * 60000
            );

            const endTime = new Date(
                start.getTime() + group.end * 60000
            );

            const label =
                `${formatTime(startTime)} – ` +
                `${formatTime(endTime)}: ` +
                `${group.exposed === 'none'
                    ? 'Low direct sun / night'
                    : `Sun on ${group.exposed}`}` +
                ` | ${from.BusStopCode} → ${to.BusStopCode}`;

            segment.title = label;
            segment.setAttribute('aria-label', label);

            segment.addEventListener('click', () => {
                zoomTo(group.coords);
                info.textContent = label;
            });

            bar.append(segment);
        }

        panel.append(bar);

        const times = document.createElement('div');

        times.style.cssText = `
            display:flex;
            justify-content:space-between;
            margin-top:8px;
            font-size:12px;
            color:#64748b;
        `;

        const arrival = new Date(
            start.getTime() + calc.elapsed * 60000
        );

        const first = document.createElement('span');
        const last = document.createElement('span');

        first.textContent = formatTime(start);
        last.textContent = formatTime(arrival);

        times.append(first, last);
        panel.append(times);

        const legend = document.createElement('p');
        legend.style.fontSize = '12px';

        legend.textContent =
            '🟠 Sun on left   🔵 Sun on right   ' +
            '⚪ Low direct sun / night';

        panel.append(legend, info);
    }

    // ==========================================
    // 9. DRAW MAP
    // ==========================================

    function draw(legs, calc, rows) {
        initializeMap();
        layer.clearLayers();

        for (const s of calc.features) {
            L.polyline([s.a, s.b], {
                color: COLORS[s.exposed],
                weight: 5,
                opacity: s.warning
                    ? 0.4
                    : 0.25 + 0.7 * s.intensity,
                dashArray: s.warning ? '7 6' : undefined
            }).addTo(layer);
        }

        const a = point(rows[0]);
        const b = point(rows[rows.length - 1]);

        if (a) {
            L.circleMarker(a, {
                radius: 7,
                color: '#137c62',
                fillOpacity: 1
            }).bindPopup('Boarding stop').addTo(layer);
        }

        if (b) {
            L.circleMarker(b, {
                radius: 7,
                color: '#b73945',
                fillOpacity: 1
            }).bindPopup('Alighting stop').addTo(layer);
        }

        const bounds = L.latLngBounds(
            legs.flatMap(leg => leg.displayCoords)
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

    // ==========================================
    // 10. RESULT DISPLAY
    // ==========================================

    function showResult(
        calc,
        method,
        weatherMessage,
        forecast
    ) {
        const total = calc.left + calc.right;

        const lp = total
            ? Math.round(calc.left / total * 100)
            : 0;

        const rp = total ? 100 - lp : 0;

        const near =
            total < 0.05 ||
            (
                total > 0 &&
                Math.abs(calc.left - calc.right) /
                total < 0.12
            );

        const choice = near
            ? 'EITHER SIDE'
            : calc.left < calc.right
                ? 'LEFT'
                : 'RIGHT';

        const confidence = method === 'fallback'
            ? 'LOW — straight-line fallback'
            : calc.unverified
                ? 'REVIEW NEEDED'
                : 'PROVISIONAL';

        const weatherSummary = forecast
            ? `
                <p class="small">
                    Average cloud cover:
                    ${Math.round(calc.avgCloud)}%
                    <br>
                    Average forecast DNI:
                    ${Math.round(calc.avgDni)} W/m²
                </p>
            `
            : '';

        result.innerHTML = `
            <div class="small">RECOMMENDED SIDE</div>

            <h2>${choice}</h2>

            <p>
                ${near
                    ? 'Both sides have similar calculated exposure.'
                    : `Estimated lower side-window exposure: ${
                        choice.toLowerCase()
                    }.`}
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
                <div class="fill" style="width:${lp}%"></div>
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
                ${escapeHTML(weatherMessage)}
            </p>

            ${weatherSummary}

            <p class="small">
                Results are estimates.
                OSRM driving routes may differ from bus routes.
                Buildings, window geometry and traffic
                are not modelled.
            </p>
        `;

        result.hidden = false;
    }

    // ==========================================
    // 11. CALCULATE JOURNEY
    // ==========================================

    calculate.addEventListener('click', async () => {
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

        const rows = currentRoute.slice(i, j + 1);
        const points = rows.map(point);

        if (points.some(p => !p)) {
            status('Missing bus stop coordinates.', true);
            return;
        }

        if (controller) controller.abort();

        controller = new AbortController();
        const requestController = controller;

        calculate.disabled = true;
        details.hidden = false;
        result.hidden = true;

        note.textContent = 'Calculating journey…';

        let legs;
        let method = 'road';
        let forecast = null;

        let weatherMessage = 'Clear-sky calculation';

        try {
            // Road routing
            try {
                if (points.length > 35) {
                    throw new Error(
                        'Demo routing limit: 35 stops'
                    );
                }

                // Separate timeout controller so a
                // routing timeout does not disable weather.
                const routingController =
                    new AbortController();

                const abortRouting = () =>
                    routingController.abort();

                requestController.signal.addEventListener(
                    'abort',
                    abortRouting,
                    { once: true }
                );

                const timeout = setTimeout(
                    abortRouting,
                    12000
                );

                try {
                    legs = await fetchRoad(
                        points,
                        routingController.signal
                    );
                } finally {
                    clearTimeout(timeout);

                    requestController.signal.removeEventListener(
                        'abort',
                        abortRouting
                    );
                }

            } catch (err) {
                if (token !== activeToken) return;

                method = 'fallback';

                legs = points.slice(0, -1).map(
                    (p, k) => fallback(
                        p,
                        points[k + 1],
                        err.message
                    )
                );
            }

            if (token !== activeToken) return;

            const estimatedMinutes = legs.reduce(
                (sum, leg, k) =>
                    sum + segmentMinutes(
                        rows[k],
                        rows[k + 1],
                        leg.length
                    ),
                0
            );

            // Weather forecast
            if (weatherMode.value === 'weather') {
                try {
                    forecast = await fetchWeather(
                        requestController.signal
                    );

                    if (token !== activeToken) return;

                    if (
                        !hasWeatherCoverage(
                            forecast,
                            start,
                            estimatedMinutes
                        )
                    ) {
                        forecast = null;

                        weatherMessage =
                            'Outside forecast coverage; ' +
                            'using clear sky.';
                    } else {
                        weatherMessage =
                            'Weather-aware forecast enabled.';
                    }

                } catch (err) {
                    if (token !== activeToken) return;

                    forecast = null;

                    weatherMessage =
                        'Weather unavailable; using clear sky.';
                }
            }

            if (token !== activeToken) return;

            const calc = evaluate(
                legs,
                rows,
                start,
                forecast
            );

            draw(legs, calc, rows);
            showWarnings(legs, rows);
            showTimeline(calc, start, rows);

            showResult(
                calc,
                method,
                weatherMessage,
                forecast
            );

            note.textContent = method === 'fallback'
                ? 'Road routing unavailable; using straight lines.'
                : calc.unverified
                    ? `${calc.unverified} leg(s) need review.`
                    : 'Road route calculated.';

        } catch (err) {
            if (token !== activeToken) return;

            console.error(err);

            status(
                `Calculation error: ${err.message}`,
                true
            );

            note.textContent =
                'Unable to calculate the journey.';

        } finally {
            if (token === activeToken) {
                calculate.disabled = false;
                controller = null;
            }
        }
    });

    // ==========================================
    // 12. RESET OLD RESULTS
    // ==========================================

    [
        service,
        direction,
        board,
        alight,
        departure,
        weatherMode
    ].forEach(el => {
        el.addEventListener('change', () => {
            activeToken++;

            if (controller) controller.abort();

            calculate.disabled = false;

            if (layer) layer.clearLayers();

            const warnings = $('routeWarnings');
            const timeline = $('exposureTimeline');

            if (warnings) warnings.hidden = true;
            if (timeline) timeline.hidden = true;

            details.hidden = true;
            result.hidden = true;
        });
    });

})();
