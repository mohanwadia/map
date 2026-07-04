(function () {

            var map = L.map('map', {
                zoomControl: false,
                attributionControl: true,
                preferCanvas: true
            }).setView([-37.8136, 144.9631], 11);

            L.control.zoom({ position: 'topright' }).addTo(map);

            L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager_nolabels/{z}/{x}/{y}{r}.png', {
                attribution: '',
                maxZoom: 19,
                subdomains: 'abcd'
            }).addTo(map);

            L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager_labels_under/{z}/{x}/{y}{r}.png', {
                attribution: '',
                maxZoom: 19,
                subdomains: 'abcd',
                pane: 'shadowPane'
            });

            var canvasRenderer = L.canvas({ padding: 0.5 });
            map.createPane('densityPane');
            map.getPane('densityPane').style.zIndex = 300;

            // SA2 choropleth sits above the basemap but below the route lines/halos,
            // so it reads as a background layer.
            map.createPane('sa2Pane');
            map.getPane('sa2Pane').style.zIndex = 250;
            var sa2Renderer = L.canvas({ pane: 'sa2Pane', padding: 0.3 });

            // Dots overlay sits above the route lines so the dwelling dots stay visible.
            map.createPane('dotsPane');
            map.getPane('dotsPane').style.zIndex = 450;
            // Dots are purely decorative - they never respond to clicks/hover themselves - but
            // being on a higher-zIndex pane than the routes means the browser would otherwise
            // deliver every click/hover on top of a dot to this pane's canvas first, silently
            // swallowing clicks on the route line underneath. Disabling pointer-events on the
            // whole pane makes it fully click-through, so routes stay clickable everywhere.
            map.getPane('dotsPane').style.pointerEvents = 'none';
            var dotsRenderer = L.canvas({ pane: 'dotsPane', padding: 0.3 });

            // ---- Frequency data ----
            var FREQ_URL = 'https://cdn.jsdelivr.net/gh/adambain014/FrequencyFinder@main/route_jsons/summary.json';
            // freqById is namespaced by route_type ('bus' / 'tram') then route_number, since bus and
            // tram routes can share the same short_name (e.g. bus 6 vs tram 6) and the source data
            // is disambiguated by its own "mode_type" field (3 = tram, 4 = bus).
            var freqById = { bus: {}, tram: {} };
            var MODE_TYPE_TO_ROUTE_TYPE = { '3': 'tram', '4': 'bus' };
            var currentPeriod = 'weekday_midday';

            // ---- Route type visibility (Bus / Tram checkboxes) ----
            var routeTypeVisibility = { bus: true, tram: true };

            var PERIODS = {
                weekday_am_peak: { label: 'Weekday AM Peak' },
                weekday_midday: { label: 'Weekday Midday' },
                weekday_offpeak: { label: 'Weekday Offpeak' },
                saturday_midday: { label: 'Saturday Midday' },
                sunday_midday: { label: 'Sunday Midday' }
            };

            // Bucketed line-weight scale: lower average wait (more frequent) = thicker line.
            var FREQ_BUCKETS = [
                { key: 'dark-red', max: 10, weight: 7.5, opacity: 0.92, color: '#5a0b0b', label: '10 min or less' },
                { key: 'red', max: 15, weight: 6, opacity: 0.9, color: '#b22323', label: '15 minutes' },
                { key: 'purple', max: 22, weight: 4.6, opacity: 0.88, color: '#6e3ea8', label: '20 minutes' },
                { key: 'blue', max: 33, weight: 3.2, opacity: 0.85, color: '#0f84a8', label: '30 minutes' },
                { key: 'teal', max: 66, weight: 2.1, opacity: 0.8, color: '#4ca3a3', label: '40-60 minutes' },
                { key: 'brown', max: Infinity, weight: 1.3, opacity: 0.62, color: '#95783b', label: 'Peak Only / Limited Service' }
            ];
            var bucketVisibility = {};
            FREQ_BUCKETS.forEach(function (bucket) { bucketVisibility[bucket.key] = true; });

            function freqBucket(min) {
                for (var i = 0; i < FREQ_BUCKETS.length; i++) { if (min === null || min === undefined || isNaN(min) ? FREQ_BUCKETS[i].key === 'brown' : min <= FREQ_BUCKETS[i].max) return FREQ_BUCKETS[i]; }
                return FREQ_BUCKETS[FREQ_BUCKETS.length - 1];
            }

            // Extracts the minutes-average-wait value for a given period from a route's summary entry.
            function periodValue(entry, period) {
                if (!entry) return null;
                var freqSummary = entry.frequency_summary || [];
                var byDay = {};
                freqSummary.forEach(function (row) { byDay[row.day] = row; });
                var peak = (entry.peak_medians && entry.peak_medians[0]) || {};

                switch (period) {
                    case 'weekday_am_peak':
                        return numOrNull(peak['Median AM Peak Wait']);
                    case 'weekday_midday':
                        return byDay.Monday ? numOrNull(byDay.Monday.daytime) : null;
                    case 'weekday_offpeak':
                        return byDay.Monday ? numOrNull(byDay.Monday.evening) : null;
                    case 'saturday_midday':
                        return byDay.Saturday ? numOrNull(byDay.Saturday.daytime) : null;
                    case 'sunday_midday':
                        return byDay.Sunday ? numOrNull(byDay.Sunday.daytime) : null;
                    default:
                        return null;
                }
            }

            function numOrNull(v) {
                return (typeof v === 'number' && !isNaN(v)) ? v : null;
            }

            function freqEntryForRoute(props) {
                var byType = freqById[props.route_type];
                return byType ? byType[props.short_name] : undefined;
            }

            function freqStyleForRoute(props) {
                var entry = freqEntryForRoute(props);
                var val = periodValue(entry, currentPeriod);
                var bucket = freqBucket(val);
                var style = { weight: bucket.weight, opacity: bucket.opacity, color: bucket.color || props.color || '#333' };
                if (bucket.dash) { style.dashArray = bucket.dash; } else { style.dashArray = null; }
                return style;
            }

            function isRouteBucketVisible(props) {
                if (!routeTypeVisibility[props.route_type]) return false;
                var entry = freqEntryForRoute(props);
                var val = periodValue(entry, currentPeriod);
                if (val === null || val === undefined || val === 0) return false;
                var bucket = freqBucket(val);
                return !!bucketVisibility[bucket.key];
            }

            // Re-stacks route lines on the shared canvas so that lower-frequency (longer wait,
            // thinner/lighter) routes are drawn last and sit on top of higher-frequency (thicker,
            // more opaque) routes wherever they overlap — otherwise thin infrequent routes can get
            // visually swallowed by the bolder lines of a frequent route running alongside them.
            function restackRoutesByFrequency() {
                var order = Object.keys(layersById).slice().sort(function (a, b) {
                    var va = periodValue(freqEntryForRoute(routesById[a].properties), currentPeriod);
                    var vb = periodValue(freqEntryForRoute(routesById[b].properties), currentPeriod);
                    if (va === null || va === undefined || isNaN(va)) va = Infinity;
                    if (vb === null || vb === undefined || isNaN(vb)) vb = Infinity;
                    return va - vb; // ascending: most-frequent (shortest wait) first, so it's drawn/stacked first
                });
                order.forEach(function (id) {
                    if (layersById[id]) layersById[id].bringToFront();
                    if (hitLayersById[id]) hitLayersById[id].bringToFront();
                });
            }

            function updateRouteVisibility() {
                // Visibility is about to change, which can invalidate any in-progress hover/picker
                // state (a route referenced there might be about to disappear) — reset up front.
                closePicker();
                clearRouteHoverState();
                Object.keys(layersById).forEach(function (id) {
                    var layer = layersById[id];
                    var densityLayer = densityLayersById[id];
                    var hitLayer = hitLayersById[id];
                    var props = routesById[id].properties;
                    var shouldBeVisible = isRouteBucketVisible(props);
                    if (shouldBeVisible) {
                        if (densityLayer && !map.hasLayer(densityLayer)) densityLayer.addTo(map);
                        if (!map.hasLayer(layer)) layer.addTo(map);
                        if (hitLayer && !map.hasLayer(hitLayer)) hitLayer.addTo(map);
                    } else {
                        if (map.hasLayer(layer)) map.removeLayer(layer);
                        if (densityLayer && map.hasLayer(densityLayer)) map.removeLayer(densityLayer);
                        if (hitLayer && map.hasLayer(hitLayer)) map.removeLayer(hitLayer);
                    }
                });
                if (activeId && !isRouteBucketVisible(routesById[activeId].properties)) {
                    clearSelection();
                }
            }

            function renderLegend() {
                var el = document.getElementById('freq-legend');
                if (!el) return;
                var rows = FREQ_BUCKETS;
                el.innerHTML = rows.map(function (b) {
                    var w = Math.max(2, Math.min(6, b.weight));
                    var dashClass = b.dash ? 'freq-swatch dashed' : 'freq-swatch';
                    var color = b.color || '#9AA3B8';
                    var checkboxHtml = b.key ?
                        '<label style="display:flex;align-items:center;gap:8px;cursor:pointer;">' +
                        '<input type="checkbox" class="freq-category-toggle" data-key="' + escapeHtmlGlobal(b.key) + '"' + (bucketVisibility[b.key] ? ' checked' : '') + ' />' +
                        '<span class="freq-legend-text">' + escapeHtmlGlobal(b.label) + '</span>' +
                        '</label>' :
                        '<span class="freq-legend-text">' + escapeHtmlGlobal(b.label) + '</span>';
                    return '<div class="freq-legend-row">' +
                        '<span class="' + dashClass + '" style="border-top-width:' + w + 'px;border-top-color:' + color + ';"></span>' +
                        checkboxHtml +
                        '</div>';
                }).join('');

                document.querySelectorAll('.freq-category-toggle').forEach(function (input) {
                    input.addEventListener('change', function () {
                        bucketVisibility[this.dataset.key] = this.checked;
                        updateRouteVisibility();
                    });
                });
            }

            function escapeHtmlGlobal(s) {
                return String(s).replace(/[&<>"']/g, function (c) {
                    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
                });
            }

            // Converts GTFS-style minutes-since-midnight (can exceed 1440) into a 12-hour clock string.
            function minutesToClock(mins) {
                if (mins === null || mins === undefined || isNaN(mins)) return '—';
                var wrapped = ((mins % 1440) + 1440) % 1440;
                var nextDay = mins >= 1440;
                var h = Math.floor(wrapped / 60);
                var m = Math.round(wrapped % 60);
                var period = h >= 12 ? 'PM' : 'AM';
                var h12 = h % 12; if (h12 === 0) h12 = 12;
                var mm = (m < 10 ? '0' : '') + m;
                return h12 + ':' + mm + ' ' + period + (nextDay ? ' (+1)' : '');
            }

            function fmtFreqValue(min) {
                if (min === null || min === undefined || isNaN(min)) return 'No service';
                return 'Every ' + Math.round(min) + ' min';
            }

            // Combines several routes' individual headways (minutes between departures) into a
            // single "how long would you wait for any of these" figure. Each route's headway h_i
            // corresponds to a departure rate of 1/h_i; departures from independent routes add up,
            // so the combined rate is sum(1/h_i) and the combined headway is the reciprocal of that
            // — equivalent to the harmonic mean of the headways divided by the route count. This is
            // the statistically correct way to combine frequencies (as opposed to a plain average or
            // plain harmonic mean of the headways, which would describe a "typical route" rather than
            // the combined service actually available at this spot).
            function combinedHeadwayMinutes(ids) {
                var rateSum = 0;
                var counted = 0;
                ids.forEach(function (id) {
                    var props = routesById[id].properties;
                    var val = periodValue(freqEntryForRoute(props), currentPeriod);
                    if (val !== null && val !== undefined && !isNaN(val) && val > 0) {
                        rateSum += 1 / val;
                        counted++;
                    }
                });
                if (!counted || rateSum <= 0) return null;
                return 1 / rateSum;
            }

            var listEl = document.getElementById('list');
            var detailEl = document.getElementById('detail');
            var searchEl = document.getElementById('search');
            var countEl = document.getElementById('route-count');

            var layersById = {};
            var densityLayersById = {};
            var hitLayersById = {};
            var routesById = {};
            var listRowsById = {};
            var activeId = null;
            var zoomOnClickEnabled = true;
            var fullBounds = null;

            function leadingNumber(name) {
                var m = /^(\d+)/.exec(name);
                return m ? parseInt(m[0], 10) : 99999;
            }

            function baseStyle(props) {
                var fs = freqStyleForRoute(props);
                return {
                    color: fs.color || props.color || '#333',
                    weight: fs.weight,
                    opacity: fs.opacity,
                    dashArray: fs.dashArray,
                    lineCap: 'round',
                    lineJoin: 'round',
                    renderer: canvasRenderer
                };
            }

            function densityStyle(props) {
                return {
                    color: '#bcc8d7',
                    weight: 2.2,
                    opacity: 0.1,
                    lineCap: 'round',
                    lineJoin: 'round',
                    renderer: canvasRenderer,
                    interactive: false
                };
            }

            function resetAllStyles() {
                Object.keys(layersById).forEach(function (id) {
                    var layer = layersById[id];
                    layer.setStyle(baseStyle(routesById[id].properties));
                });
            }

            function dimAllExcept(id) {
                Object.keys(layersById).forEach(function (k) {
                    var layer = layersById[k];
                    if (k === id) {
                        var fs = freqStyleForRoute(routesById[k].properties);
                        layer.setStyle({ weight: Math.max(fs.weight, 5), opacity: 1, dashArray: null });
                        layer.bringToFront();
                    } else {
                        layer.setStyle({ weight: 2, opacity: 0.12 });
                    }
                });
            }

            function fmtInt(n) {
                return n.toLocaleString('en-AU');
            }

            function renderList(filterText) {
                listEl.innerHTML = '';
                var q = (filterText || '').trim().toLowerCase();
                var order = Object.keys(routesById).sort(function (a, b) {
                    var pa = routesById[a].properties, pb = routesById[b].properties;
                    var na = leadingNumber(pa.short_name), nb = leadingNumber(pb.short_name);
                    if (na !== nb) return na - nb;
                    return pa.short_name.localeCompare(pb.short_name);
                });

                var shown = 0;
                var matchedIds = [];
                order.forEach(function (id) {
                    var props = routesById[id].properties;
                    if (!isRouteBucketVisible(props)) return;
                    var hay = (props.short_name + ' ' + props.long_name).toLowerCase();
                    var match = !q || hay.indexOf(q) !== -1;
                    if (!match) return;
                    shown++;
                    matchedIds.push(id);

                    var row = document.createElement('div');
                    row.className = 'row' + (id === activeId ? ' active' : '');
                    row.dataset.id = id;

                    var badge = document.createElement('div');
                    badge.className = 'badge';
                    badge.style.background = props.color;
                    badge.style.color = props.text_color;
                    badge.textContent = props.short_name;

                    var name = document.createElement('div');
                    name.className = 'row-name';
                    name.textContent = props.long_name;

                    row.appendChild(badge);
                    row.appendChild(name);
                    row.addEventListener('click', function () { selectRoute(id, true); });
                    row.addEventListener('mouseenter', function () { previewRoute(id); });
                    row.addEventListener('mouseleave', function () { unpreviewRoute(id); });

                    listEl.appendChild(row);
                    listRowsById[id] = row;
                });

                if (shown === 0) {
                    var empty = document.createElement('div');
                    empty.className = 'empty-state';
                    empty.textContent = 'No routes match “' + filterText + '”.';
                    listEl.appendChild(empty);
                }

                countEl.textContent = q ? (shown + ' of ' + order.length) : order.length;

                // dim/undim map lines to match filter
                window.__filterActive = !!q;
                order.forEach(function (id) {
                    var layer = layersById[id];
                    if (id === activeId) return;
                    if (!isRouteBucketVisible(routesById[id].properties)) {
                        if (map.hasLayer(layer)) map.removeLayer(layer);
                        return;
                    }
                    if (!map.hasLayer(layer)) map.addLayer(layer);
                    var fs = freqStyleForRoute(routesById[id].properties);
                    if (!q) {
                        layer.setStyle({ opacity: fs.opacity, weight: fs.weight, dashArray: fs.dashArray });
                    } else if (matchedIds.indexOf(id) !== -1) {
                        layer.setStyle({ opacity: Math.min(fs.opacity + 0.1, 1), weight: fs.weight + 0.4, dashArray: fs.dashArray });
                    } else {
                        layer.setStyle({ opacity: 0.06, weight: 1.4, dashArray: fs.dashArray });
                    }
                });
            }

            function previewRoute(id) {
                if (id === activeId) return;
                var fs = freqStyleForRoute(routesById[id].properties);
                if (activeId) {
                    layersById[id].setStyle({ weight: Math.max(fs.weight + 1.5, 4.5), opacity: 1, dashArray: null });
                } else {
                    layersById[id].setStyle({ weight: Math.max(fs.weight + 1.5, 4.5), opacity: 1, dashArray: null });
                }
                layersById[id].bringToFront();
            }
            function unpreviewRoute(id) {
                if (id === activeId) return;
                if (activeId) {
                    layersById[id].setStyle({ weight: 2, opacity: 0.12, dashArray: null });
                    return;
                }
                var q = searchEl.value.trim();
                if (!q) {
                    var fs = freqStyleForRoute(routesById[id].properties);
                    layersById[id].setStyle({ weight: fs.weight, opacity: fs.opacity, dashArray: fs.dashArray });
                } else {
                    renderList(q);
                }
            }

            function selectRoute(id, fly) {
                clearSa2Selection();
                activeId = id;
                var feature = routesById[id];
                var props = feature.properties;
                document.getElementById('panel').style.display = 'flex';

                dimAllExcept(id);

                if (fly !== false && zoomOnClickEnabled) {
                    map.flyToBounds(layersById[id].getBounds(), { paddingTopRight: [panelPad(), 40], paddingBottomLeft: [40, 40], duration: 0.6 });
                }

                detailEl.style.display = 'block';

                var freqEntry = freqEntryForRoute(props);
                var freqHtml = '<p class="block-label">Frequency</p>';
                if (freqEntry) {
                    Object.keys(PERIODS).forEach(function (key) {
                        var val = periodValue(freqEntry, key);
                        freqHtml += '<div class="freq-row' + (key === currentPeriod ? ' current' : '') + '">' +
                            '<span class="freq-row-period">' + escapeHtml(PERIODS[key].label) + '</span>' +
                            '<span class="freq-row-value">' + escapeHtml(fmtFreqValue(val)) + '</span>' +
                            '</div>';
                    });
                } else {
                    freqHtml += '<div class="freq-row"><span class="freq-row-period">No frequency data available for this route.</span></div>';
                }

                var spanHtml = '<p class="block-label">Service span</p>';
                if (freqEntry && freqEntry.span_stats) {
                    var spanByDay = {};
                    freqEntry.span_stats.forEach(function (row) { spanByDay[row.day] = row; });
                    var spanGroups = [
                        { label: 'Weekday', day: 'monday' },
                        { label: 'Saturday', day: 'saturday' },
                        { label: 'Sunday', day: 'sunday' }
                    ];
                    spanGroups.forEach(function (g) {
                        var row = spanByDay[g.day];
                        if (!row) return;
                        spanHtml += '<div class="span-row">' +
                            '<p class="span-row-label">' + escapeHtml(g.label) + '</p>' +
                            '<p class="span-row-value">' + minutesToClock(row.full_coverage_start) + ' – ' + minutesToClock(row.full_coverage_end) + '</p>' +
                            '</div>';
                    });
                } else {
                    spanHtml += '<div class="span-row"><p class="span-row-value">No span data available.</p></div>';
                }

                detailEl.innerHTML =
                    '<div style="display:flex;justify-content:flex-end;">' +
                    '<button class="detail-close-btn" id="back-btn" aria-label="Close route details">×</button>' +
                    '</div>' +
                    '<div class="detail-badge" style="background:' + props.color + ';color:' + props.text_color + '">' + escapeHtml(props.short_name) + '</div>' +
                    '<h2 class="detail-title">' + escapeHtml(props.long_name) + '</h2>' +
                    spanHtml +
                    freqHtml;

                document.getElementById('back-btn').addEventListener('click', clearSelection);

                updateUrl(id);
            }

            function clearSelection() {
                activeId = null;
                resetAllStyles();
                document.getElementById('panel').style.display = 'none';
                detailEl.style.display = 'none';
                detailEl.innerHTML = '';
                renderList(searchEl.value);
                updateUrl(null);
            }

            function escapeHtml(s) {
                return String(s).replace(/[&<>"']/g, function (c) {
                    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
                });
            }

            function panelPad() {
                return window.innerWidth <= 680 ? 20 : 400;
            }

            function updateUrl(id) {
                var url = new URL(window.location);
                if (id) {
                    url.searchParams.set('route', routesById[id].properties.short_name);
                    url.searchParams.delete('sa2');
                } else {
                    url.searchParams.delete('route');
                }
                window.history.replaceState({}, '', url);
            }

            function updateSa2Url(code) {
                var url = new URL(window.location);
                if (code) {
                    url.searchParams.set('sa2', code);
                    url.searchParams.delete('route');
                } else {
                    url.searchParams.delete('sa2');
                }
                window.history.replaceState({}, '', url);
            }

            searchEl.addEventListener('input', function () {
                renderList(searchEl.value);
            });

            var freqSelectEl = document.getElementById('freq-select');
            freqSelectEl.value = currentPeriod;
            freqSelectEl.addEventListener('change', function () {
                currentPeriod = freqSelectEl.value;
                if (activeId) {
                    selectRoute(activeId, false); // restyles map + refreshes detail panel for new period
                } else {
                    resetAllStyles();
                }
                updateRouteVisibility();
                restackRoutesByFrequency();
                renderList(searchEl.value);
            });

            renderLegend();

            document.querySelectorAll('.route-type-toggle').forEach(function (input) {
                input.addEventListener('change', function () {
                    routeTypeVisibility[this.dataset.type] = this.checked;
                    updateRouteVisibility();
                });
            });

            // ---- SA2 background choropleth ----
            // Data: ABS SA2 2021 boundaries joined to the "Improving bus services" dashboard export.
            var SA2_URL = 'sa2_data.geojson';
            // ABS SA1 2021 boundaries (the sub-areas each SA2 is made up of) joined to 2021
            // Census dwelling counts (Total_PDs_Dwellings). Used only to place dwelling dots
            // more realistically within an SA2 - fetched lazily (only once the dots overlay
            // is actually turned on) since most visits never touch it.
            var SA1_URL = 'sa1_data.geojson';
            var sa2Layer = null;
            var sa2LayersByCode = {};
            var sa2FeatureList = []; // { code, feature, layer, bounds } - used for manual hit-testing
            var activeSa2Code = null;
            var hoveredSa2Code = null;
            var currentSa2Metric = '';
            var hoverEffectsEnabled = true;
            var routeHoverId = null; // route currently hovered on the map, used to suppress SA2 hover feedback

            // ---- Multi-route overlap detection ----
            // When several visible routes share the same drawn path (e.g. a high-frequency
            // route that's fully overlapped by lower-frequency ones), Leaflet's canvas hit-test
            // only ever reports the topmost hit layer at a point, so the routes underneath become
            // unclickable. To fix this we do our own point-to-polyline hit test across ALL visible
            // routes whenever the (fast, built-in) hit test tells us the cursor/tap is over *a*
            // route, and if it finds more than one, we show a list so the user can choose.
            var routeBoundsById = {}; // route_id -> L.LatLngBounds, precomputed once per route
            var ROUTE_HIT_TOLERANCE_PX = 9; // matches half the hitLayer's 18px weight
            var currentHoverIds = null; // ids currently previewed/highlighted from hover (1 or more)
            var pickerOpenIds = null; // non-null while the click-to-pick popup is pinned open
            var routeHoverRafScheduled = false;
            var pendingRouteHoverEvent = null;

            var SA2_COLOR_STOPS = {
                access: ['#c0392b', '#e67e22', '#f1c40f', '#7dbb54', '#1a8a4a'],   // red -> amber -> yellow -> green
                access_rev: ['#1a8a4a', '#7dbb54', '#f1c40f', '#e67e22', '#c0392b'],   // green -> amber -> red (bad when high)
                seifa: ['#eef4fb', '#b7d3ea', '#6fa8d6', '#3573b0', '#0d3f70'],   // light -> dark blue
                count: ['#2a2110', '#6b4a1a', '#a86d1f', '#d69331', '#FFB020']    // dark -> accent amber
            };

            var SA2_METRICS = {
                bus400: {
                    prop: '% dwellings within 400m of any bus service',
                    label: 'Any bus service within 400m', shortLabel: 'Any bus · 400m', format: 'percent',
                    domain: [0, 1], palette: 'access',
                    caption: 'Share of dwellings within 400m walk of any bus stop.'
                },
                bus800hq: {
                    prop: '% dwellings with 800m of a high quality bus service',
                    label: 'High-quality bus service within 800m', shortLabel: 'HQ bus · 800m', format: 'percent',
                    domain: [0, 1], palette: 'access',
                    caption: 'Share of dwellings within 800m of a high-frequency bus service.'
                },
                pt400: {
                    prop: '% dwellings within 400m of any public transport service',
                    label: 'Any PT within 400m', shortLabel: 'Any PT · 400m', format: 'percent',
                    domain: [0, 1], palette: 'access',
                    caption: 'Share of dwellings within 400m walk of any PT service (bus, train or tram).'
                },
                pt800hq: {
                    prop: '% dwellings with 800m of a high quality public transport service',
                    label: 'High-quality PT within 800m', shortLabel: 'HQ PT · 800m', format: 'percent',
                    domain: [0, 1], palette: 'access',
                    caption: 'Share of dwellings within 800m of a high-frequency PT service.'
                },
                seifa_decile: {
                    prop: 'SEIFA_Decile',
                    label: 'SEIFA decile', shortLabel: 'SEIFA decile', format: 'decile',
                    domain: [1, 10], palette: 'seifa',
                    caption: 'SEIFA decile, 1 = most disadvantaged 10% of areas nationally, 10 = least.'
                },
                population: {
                    prop: 'population_2025',
                    label: 'Population', shortLabel: 'Population', format: 'count',
                    domain: [0, 37000], palette: 'count', colorBy: 'percentile',
                    caption: 'Estimated resident population by SA2, 2025.'
                },
                dwellings: {
                    prop: 'dwellings_2025',
                    label: 'Dwellings', shortLabel: 'Dwellings', format: 'count',
                    domain: [0, 21000], palette: 'count', colorBy: 'percentile',
                    caption: 'Estimated dwelling count by SA2, 2025.'
                }
            };

            // ---- Dwelling dots overlay ----
            // Each option computes an estimated dwelling count per SA2 (dwellings_2025 ×
            // the relevant PT-access share, or its complement), the same formula used for
            // the old people_served/people_isolated choropleth metrics. Positions are
            // randomly scattered (rejection-sampled) within the SA2's SA1 sub-areas, weighted
            // by each SA1's 2021 Census dwelling count (see sa1_data.geojson / sa1BySa2 below)
            // so dots cluster more realistically towards the SA2's denser pockets instead of
            // being equally likely anywhere across it - they still don't represent real
            // dwelling locations, just a more plausible distribution than pure-uniform.
            //
            // The number of dwellings represented by one dot scales with zoom: zoomed out,
            // one dot stands for many dwellings; zoomed in, one dot can stand for as few as 1.
            // Breakpoints are all round numbers. Dots are stable across zoom/pan: each SA2
            // gets a single shared pool of random points that only ever grows (never
            // reshuffled), so zooming in reveals additional points from that same pool
            // instead of moving the ones already on screen, and zooming out hides points
            // from the end of the pool rather than discarding them.
            var DOTS_ZOOM_BREAKPOINTS = [
                { zoom: 0, per: 500 },
                { zoom: 11, per: 200 },
                { zoom: 12, per: 100 },
                { zoom: 13, per: 50 },
                { zoom: 14, per: 20 },
                { zoom: 15, per: 10 },
                { zoom: 16, per: 5 },
                { zoom: 17, per: 1 }
            ];

            function dotsPerUnitForZoom(zoom) {
                var per = DOTS_ZOOM_BREAKPOINTS[0].per;
                for (var i = 0; i < DOTS_ZOOM_BREAKPOINTS.length; i++) {
                    if (zoom >= DOTS_ZOOM_BREAKPOINTS[i].zoom) per = DOTS_ZOOM_BREAKPOINTS[i].per;
                }
                return per;
            }

            var DOT_METRICS = {
                served_pt400: {
                    computeCount: function (props) {
                        var dwell = props['dwellings_2025'];
                        var pct = props['% dwellings within 400m of any public transport service'];
                        if (typeof dwell !== 'number' || typeof pct !== 'number' || isNaN(dwell) || isNaN(pct)) return null;
                        return dwell * pct;
                    },
                    label: 'Dwellings served by PT',
                    baseCaption: 'Dwellings within 400m of PT.',
                    color: '#000000'
                },
                isolated_pt400: {
                    computeCount: function (props) {
                        var dwell = props['dwellings_2025'];
                        var pct = props['% dwellings within 400m of any public transport service'];
                        if (typeof dwell !== 'number' || typeof pct !== 'number' || isNaN(dwell) || isNaN(pct)) return null;
                        return dwell * (1 - pct);
                    },
                    label: 'Dwellings isolated from PT',
                    baseCaption: 'Dwellings >400m from PT.',
                    color: '#000000'
                },
                served_pt800hq: {
                    computeCount: function (props) {
                        var dwell = props['dwellings_2025'];
                        var pct = props['% dwellings with 800m of a high quality public transport service'];
                        if (typeof dwell !== 'number' || typeof pct !== 'number' || isNaN(dwell) || isNaN(pct)) return null;
                        return dwell * pct;
                    },
                    label: 'Dwellings served by high-quality PT',
                    baseCaption: 'Dwellings within 800m of high-quality PT.',
                    color: '#000000'
                },
                isolated_pt800hq: {
                    computeCount: function (props) {
                        var dwell = props['dwellings_2025'];
                        var pct = props['% dwellings with 800m of a high quality public transport service'];
                        if (typeof dwell !== 'number' || typeof pct !== 'number' || isNaN(dwell) || isNaN(pct)) return null;
                        return dwell * (1 - pct);
                    },
                    label: 'Dwellings isolated from high-quality PT',
                    baseCaption: 'Dwellings >800m from high-quality PT.',
                    color: '#000000'
                }
            };

            // ---- SA1 sub-areas (for realistic within-SA2 dot placement) ----
            // sa1BySa2: SA2_CODE21 -> array of { code, feature, bounds, weight }, one entry
            // per SA1 belonging to that SA2. `weight` is the SA1's 2021 dwelling count, used
            // to bias which SA1 a given dot lands in so denser sub-areas get more dots instead
            // of every dot being equally likely anywhere in the (often lumpy) SA2.
            var sa1BySa2 = {};
            var sa1DataPromise = null;
            var sa1DataReady = false;

            // Scans a GeoJSON Polygon/MultiPolygon's outer ring(s) only (holes are always
            // inside the outer extent, so they don't affect the bounding box) to build an
            // L.LatLngBounds without needing to add anything to the map.
            function computeBoundsForFeature(feature) {
                var minLng = Infinity, maxLng = -Infinity, minLat = Infinity, maxLat = -Infinity;
                function scanRing(ring) {
                    for (var i = 0; i < ring.length; i++) {
                        var lng = ring[i][0], lat = ring[i][1];
                        if (lng < minLng) minLng = lng;
                        if (lng > maxLng) maxLng = lng;
                        if (lat < minLat) minLat = lat;
                        if (lat > maxLat) maxLat = lat;
                    }
                }
                var geom = feature.geometry;
                if (geom.type === 'Polygon') {
                    scanRing(geom.coordinates[0]);
                } else if (geom.type === 'MultiPolygon') {
                    for (var i = 0; i < geom.coordinates.length; i++) scanRing(geom.coordinates[i][0]);
                }
                return L.latLngBounds([minLat, minLng], [maxLat, maxLng]);
            }

            // Fetches and indexes sa1_data.geojson exactly once, on first use. If it fails to
            // load (missing file, network error, etc.) sa1DataReady stays false and dot
            // placement transparently falls back to the previous whole-SA2 behaviour.
            function ensureSa1Data() {
                if (!sa1DataPromise) {
                    sa1DataPromise = fetch(SA1_URL)
                        .then(function (r) { if (!r.ok) throw new Error('sa1 http ' + r.status); return r.json(); })
                        .then(function (fc) {
                            fc.features.forEach(function (feature) {
                                var sa2 = feature.properties.SA2_CODE21;
                                var list = sa1BySa2[sa2];
                                if (!list) { list = []; sa1BySa2[sa2] = list; }
                                list.push({
                                    code: feature.properties.SA1_CODE21,
                                    feature: feature,
                                    bounds: computeBoundsForFeature(feature),
                                    weight: feature.properties.dwellings_2021 || 0
                                });
                            });
                            sa1DataReady = true;
                        })
                        .catch(function (err) {
                            console.warn('Could not load SA1 sub-area data, falling back to whole-SA2 dot placement:', err.message);
                            sa1DataReady = false;
                        });
                }
                return sa1DataPromise;
            }

            // Picks one of an SA2's SA1 sub-areas at random, weighted by each SA1's dwelling
            // count, so a denser SA1 is proportionally more likely to receive the next dot.
            // Falls back to equal weighting if none of the SA1s have dwelling data.
            function pickWeightedSa1(sa1List) {
                var total = 0;
                for (var i = 0; i < sa1List.length; i++) total += sa1List[i].weight;
                if (total <= 0) return sa1List[Math.floor(Math.random() * sa1List.length)];
                var r = Math.random() * total;
                for (var j = 0; j < sa1List.length; j++) {
                    r -= sa1List[j].weight;
                    if (r <= 0) return sa1List[j];
                }
                return sa1List[sa1List.length - 1];
            }

            // sa2PointPools: code -> array of L.LatLng. Shared across all dot metrics since
            // the *positions* are metric-agnostic; only the count shown per metric differs.
            // The pool only ever grows (append-only) so previously-shown points never move.
            var sa2PointPools = {};
            // dotsMetricState: metricKey -> { group: L.LayerGroup, bySa2: { code: { markers: [...], shownCount } } }
            var dotsMetricState = {};
            var currentDotsMetric = '';

            // Reads a metric's value for a feature's properties, supporting both plain
            // property lookups (m.prop) and derived metrics (m.compute).
            function sa2MetricValue(metricKey, props) {
                var m = SA2_METRICS[metricKey];
                if (!m) return null;
                if (typeof m.compute === 'function') return m.compute(props);
                return props[m.prop];
            }

            function hexToRgb(hex) {
                var n = parseInt(hex.slice(1), 16);
                return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
            }

            function rgbToHex(rgb) {
                return '#' + rgb.map(function (v) {
                    return Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
                }).join('');
            }

            function interpolatePalette(stops, t) {
                t = Math.max(0, Math.min(1, t));
                var n = stops.length - 1;
                var seg = Math.min(n - 1, Math.floor(t * n));
                var localT = (t * n) - seg;
                var c0 = hexToRgb(stops[seg]);
                var c1 = hexToRgb(stops[seg + 1]);
                var rgb = c0.map(function (v, i) { return v + (c1[i] - v) * localT; });
                return rgbToHex(rgb);
            }

            function sa2ColorForValue(metricKey, value) {
                var m = SA2_METRICS[metricKey];
                if (value === null || value === undefined || isNaN(value)) return '#3a4155';
                var t;
                if (m.colorBy === 'percentile') {
                    // Raw-count metrics (population, dwellings, served/isolated) are heavily
                    // skewed by a handful of large-SA2 outliers, so a fixed 0..max domain
                    // crams almost every area into one end of the palette. Rank against every
                    // other SA2 instead, so colour reflects "high/low relative to Melbourne"
                    // rather than "high/low relative to the single biggest area".
                    var rank = sa2Percentile(metricKey, value); // 0-100, or null if stats not built yet
                    t = (rank === null) ? 0.5 : rank / 100;
                } else {
                    t = (value - m.domain[0]) / (m.domain[1] - m.domain[0]);
                }
                return interpolatePalette(SA2_COLOR_STOPS[m.palette], t);
            }

            function sa2FormatValue(format, value) {
                if (value === null || value === undefined || isNaN(value)) return 'No data';
                switch (format) {
                    case 'percent': return Math.round(value * 100) + '%';
                    case 'count': return Math.round(value).toLocaleString();
                    case 'decile': return 'Decile ' + Math.round(value);
                    case 'score': return Math.round(value).toLocaleString();
                    default: return String(value);
                }
            }

            // ---- Percentile context ----
            // sa2MetricStats holds a sorted array of every SA2's numeric value for each metric,
            // built once the boundary data has loaded, so the detail panel can say things like
            // "higher than 72% of Melbourne areas" instead of just showing a raw number.
            var sa2MetricStats = {};

            function buildSa2MetricStats() {
                Object.keys(SA2_METRICS).forEach(function (key) {
                    var m = SA2_METRICS[key];
                    var vals = [];
                    sa2FeatureList.forEach(function (entry) {
                        var v = sa2MetricValue(key, entry.feature.properties);
                        if (typeof v === 'number' && !isNaN(v)) vals.push(v);
                    });
                    vals.sort(function (a, b) { return a - b; });
                    sa2MetricStats[key] = vals;
                });
            }

            // Share of areas at or below this value, 0-100.
            function sa2Percentile(metricKey, value) {
                if (value === null || value === undefined || isNaN(value)) return null;
                var sorted = sa2MetricStats[metricKey];
                if (!sorted || !sorted.length) return null;
                var lo = 0, hi = sorted.length;
                while (lo < hi) {
                    var mid = (lo + hi) >> 1;
                    if (sorted[mid] <= value) lo = mid + 1; else hi = mid;
                }
                return Math.round((lo / sorted.length) * 100);
            }

            function sa2PercentileDisplay(metricKey, value) {
                var rank = sa2Percentile(metricKey, value);
                var m = SA2_METRICS[metricKey];
                if (rank !== null && m && m.reversePercentile) {
                    return 100 - rank;
                }
                return rank;
            }

            function ordinal(n) {
                var v = Math.abs(n) % 100;
                var t = v % 10;
                if (v >= 11 && v <= 13) return n + 'th';
                if (t === 1) return n + 'st';
                if (t === 2) return n + 'nd';
                if (t === 3) return n + 'rd';
                return n + 'th';
            }

            function seifaBandLabel(decile) {
                if (decile === null || decile === undefined || isNaN(decile)) return null;
                if (decile <= 2) return 'Most disadvantaged';
                if (decile <= 4) return 'Below average';
                if (decile <= 6) return 'Average';
                if (decile <= 8) return 'Above average';
                return 'Most advantaged';
            }

            function sa2StyleFor(metricKey) {
                return function (feature) {
                    if (!metricKey) return { renderer: sa2Renderer, pane: 'sa2Pane', stroke: false, opacity: 0, fillOpacity: 0 };
                    var m = SA2_METRICS[metricKey];
                    var val = sa2MetricValue(metricKey, feature.properties);
                    return {
                        renderer: sa2Renderer,
                        pane: 'sa2Pane',
                        stroke: true,
                        color: 'rgba(23, 27, 36, 0.35)',
                        weight: 0.6,
                        fillColor: sa2ColorForValue(metricKey, val),
                        fillOpacity: 0.62
                    };
                };
            }

            function sa2BaseStyleObj(feature) {
                return sa2StyleFor(currentSa2Metric)(feature);
            }

            function sa2HoverStyleObj(feature) {
                var base = sa2BaseStyleObj(feature);
                return Object.assign({}, base, {
                    stroke: true,
                    weight: 1.8,
                    color: 'rgba(255, 176, 32, 0.8)',
                    fillOpacity: Math.min((base.fillOpacity || 0) + 0.2, 0.9)
                });
            }

            function sa2ActiveStyleObj(feature) {
                var base = sa2BaseStyleObj(feature);
                return Object.assign({}, base, {
                    stroke: true,
                    weight: 2.6,
                    color: '#FFB020',
                    fillOpacity: Math.min((base.fillOpacity || 0) + 0.26, 0.94)
                });
            }

            function sa2StyleForCode(code) {
                if (code === activeSa2Code) return sa2ActiveStyleObj;
                return sa2BaseStyleObj;
            }

            // ---- Manual hit-testing ----
            // The route lines and their density-halo layer sit in panes above sa2Pane, and
            // their canvas elements cover the whole map regardless of what's drawn, so real
            // Leaflet layer click/mouseover events on the SA2 polygons never fire. We hit-test
            // by hand against the map's own click/mousemove events instead.
            function pointInRing(x, y, ring) {
                var inside = false;
                for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
                    var xi = ring[i][0], yi = ring[i][1];
                    var xj = ring[j][0], yj = ring[j][1];
                    var intersect = ((yi > y) !== (yj > y)) &&
                        (x < (xj - xi) * (y - yi) / (yj - yi) + xi);
                    if (intersect) inside = !inside;
                }
                return inside;
            }

            function pointInPolygonRings(x, y, rings) {
                if (!pointInRing(x, y, rings[0])) return false;
                for (var i = 1; i < rings.length; i++) {
                    if (pointInRing(x, y, rings[i])) return false; // inside a hole
                }
                return true;
            }

            function pointInFeature(latlng, feature) {
                var x = latlng.lng, y = latlng.lat;
                var geom = feature.geometry;
                if (geom.type === 'Polygon') {
                    return pointInPolygonRings(x, y, geom.coordinates);
                } else if (geom.type === 'MultiPolygon') {
                    for (var i = 0; i < geom.coordinates.length; i++) {
                        if (pointInPolygonRings(x, y, geom.coordinates[i])) return true;
                    }
                }
                return false;
            }

            function findSa2AtLatLng(latlng) {
                for (var i = 0; i < sa2FeatureList.length; i++) {
                    var entry = sa2FeatureList[i];
                    if (!entry.bounds.contains(latlng)) continue;
                    if (pointInFeature(latlng, entry.feature)) return entry.code;
                }
                return null;
            }

            // ---- Dwelling dots overlay: random point-in-polygon sampling ----
            // Rejection-samples random lat/lngs and keeps the ones that fall inside the actual
            // polygon (reusing the same pointInFeature test as the SA2 hit-testing above), up
            // to `count` points or a generous attempt cap.
            //
            // When SA1 data is loaded, each new point first picks one of the SA2's SA1
            // sub-areas (weighted by 2021 dwelling counts, see pickWeightedSa1) and is sampled
            // within that SA1's own bounding box/polygon instead of the whole SA2's - this is
            // what makes denser pockets of an SA2 get proportionally more dots rather than
            // dots being equally likely anywhere across the (often large, uneven) SA2. If SA1
            // data isn't available for this SA2 (still loading, failed to fetch, or no SA1s
            // matched), it falls back to sampling across the whole SA2 polygon as before.
            function randomPointsInFeature(entry, count) {
                var pts = [];
                if (count <= 0) return pts;
                var sa1List = sa1BySa2[entry.code];
                var useSa1 = !!(sa1List && sa1List.length);
                var attempts = 0;
                var maxAttempts = Math.max(500, count * 60);
                while (pts.length < count && attempts < maxAttempts) {
                    attempts++;
                    var target = useSa1 ? pickWeightedSa1(sa1List) : entry;
                    var bounds = target.bounds;
                    var south = bounds.getSouth(), north = bounds.getNorth();
                    var west = bounds.getWest(), east = bounds.getEast();
                    var lat = south + Math.random() * (north - south);
                    var lng = west + Math.random() * (east - west);
                    var ll = L.latLng(lat, lng);
                    if (pointInFeature(ll, target.feature)) pts.push(ll);
                }
                return pts;
            }

            function ensurePointPool(entry, minCount) {
                var pool = sa2PointPools[entry.code];
                if (!pool) { pool = []; sa2PointPools[entry.code] = pool; }
                if (pool.length < minCount) {
                    var extra = randomPointsInFeature(entry, minCount - pool.length);
                    Array.prototype.push.apply(pool, extra);
                }
                return pool;
            }

            function ensureDotsMetricState(metricKey) {
                var state = dotsMetricState[metricKey];
                if (!state) {
                    state = { group: L.layerGroup(), bySa2: {} };
                    dotsMetricState[metricKey] = state;
                }
                return state;
            }

            // Sets how many of an SA2's dots should currently be visible for a metric.
            // Grows the shared point pool/marker list the first time more dots are needed
            // than have ever been created (positions are appended, never reshuffled), then
            // adds or removes just the difference between what's shown now and what's
            // wanted - so existing dots on screen never move or get regenerated.
            function setSa2DotCount(metricKey, entry, numDots) {
                var m = DOT_METRICS[metricKey];
                var state = ensureDotsMetricState(metricKey);
                var sState = state.bySa2[entry.code];
                if (!sState) { sState = { markers: [], shownCount: 0 }; state.bySa2[entry.code] = sState; }

                if (numDots > sState.markers.length) {
                    var pool = ensurePointPool(entry, numDots);
                    for (var i = sState.markers.length; i < numDots; i++) {
                        sState.markers.push(L.circleMarker(pool[i], {
                            renderer: dotsRenderer,
                            pane: 'dotsPane',
                            radius: 2,
                            stroke: false,
                            fillColor: m.color,
                            fillOpacity: 0.85
                        }));
                    }
                }

                if (numDots > sState.shownCount) {
                    for (var j = sState.shownCount; j < numDots; j++) state.group.addLayer(sState.markers[j]);
                } else if (numDots < sState.shownCount) {
                    for (var k = numDots; k < sState.shownCount; k++) state.group.removeLayer(sState.markers[k]);
                }
                sState.shownCount = numDots;
            }

            // Recomputes dot counts for the active metric at the current zoom/viewport.
            // Only SA2s intersecting the visible map area are given dots (with dot counts
            // for off-screen areas dropped to 0, not discarded), which keeps the point count
            // reasonable even at the finest (1 dwelling per dot) zoom level.
            function refreshDots() {
                if (!currentDotsMetric || !sa2FeatureList.length) return;
                var m = DOT_METRICS[currentDotsMetric];
                var perUnit = dotsPerUnitForZoom(map.getZoom());
                var viewBounds = map.getBounds();
                sa2FeatureList.forEach(function (entry) {
                    var count = m.computeCount(entry.feature.properties);
                    var inView = viewBounds.intersects(entry.bounds);
                    var numDots = (inView && typeof count === 'number' && !isNaN(count) && count > 0)
                        ? Math.round(count / perUnit) : 0;
                    setSa2DotCount(currentDotsMetric, entry, numDots);
                });
                updateDotsCaption(perUnit);
            }

            function updateDotsCaption(perUnit) {
                var ratioEl = document.getElementById('dots-ratio');
                var capEl = document.getElementById('dots-legend-caption');
                if (!currentDotsMetric) return;
                var m = DOT_METRICS[currentDotsMetric];
                var placementNote = sa1DataReady
                    ? ' Random positions within area.'
                    : ' Random positions within area.';
                ratioEl.innerHTML = '1 dot &#8776; <span class="dots-ratio-value">' + perUnit.toLocaleString() +
                    '</span> dwelling' + (perUnit === 1 ? '' : 's');
                capEl.textContent = m.baseCaption + placementNote;
            }

            function renderDotsLegend(metricKey) {
                var legendEl = document.getElementById('dots-legend');
                if (!metricKey) {
                    legendEl.classList.remove('visible');
                    return;
                }
                legendEl.classList.add('visible');
            }

            function updateDotsDisplay(metricKey) {
                if (currentDotsMetric && dotsMetricState[currentDotsMetric]) {
                    map.removeLayer(dotsMetricState[currentDotsMetric].group);
                }
                currentDotsMetric = metricKey;
                renderDotsLegend(metricKey);
                if (!metricKey) return;
                ensureDotsMetricState(metricKey).group.addTo(map);
                // Make sure SA1 sub-area data is loaded (or has failed/fallen back) before the
                // first placement, so dots aren't placed uniformly and then never re-placed.
                ensureSa1Data().then(function () {
                    if (currentDotsMetric === metricKey) refreshDots();
                });
            }

            function sa2TooltipHtml(metricKey, props) {
                var m = SA2_METRICS[metricKey];
                var val = sa2MetricValue(metricKey, props);
                return '<div class="tt-name">' + escapeHtmlGlobal(props.Area || props.SA2_CODE21) + '</div>' +
                    '<div class="tt-value">' + escapeHtmlGlobal(m.label) + ': <strong>' + sa2FormatValue(m.format, val) + '</strong></div>';
            }

            function routeTooltipHtml(id) {
                var props = routesById[id].properties;
                var freqEntry = freqEntryForRoute(props);
                var val = periodValue(freqEntry, currentPeriod);
                return '<div class="tt-name">' +
                    '<span class="tt-badge" style="background:' + props.color + ';color:' + props.text_color + '">' + escapeHtmlGlobal(props.short_name) + '</span>' +
                    escapeHtmlGlobal(props.long_name) +
                    '</div>' +
                    '<div class="tt-value">' + escapeHtmlGlobal(PERIODS[currentPeriod].label) + ': <strong>' + escapeHtmlGlobal(fmtFreqValue(val)) + '</strong></div>';
            }

            function pointToSegmentDistSq(p, a, b) {
                var dx = b.x - a.x, dy = b.y - a.y;
                if (dx === 0 && dy === 0) {
                    var ddx = p.x - a.x, ddy = p.y - a.y;
                    return ddx * ddx + ddy * ddy;
                }
                var t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy);
                t = Math.max(0, Math.min(1, t));
                var cx = a.x + t * dx, cy = a.y + t * dy;
                var ex = p.x - cx, ey = p.y - cy;
                return ex * ex + ey * ey;
            }

            // Minimum on-screen (layer point) distance from pt to a LineString/MultiLineString geometry.
            function minLayerPointDistanceToGeometry(geometry, pt) {
                var lines;
                if (geometry.type === 'LineString') lines = [geometry.coordinates];
                else if (geometry.type === 'MultiLineString') lines = geometry.coordinates;
                else return Infinity;
                var minDistSq = Infinity;
                for (var li = 0; li < lines.length; li++) {
                    var coords = lines[li];
                    var prevPt = null;
                    for (var i = 0; i < coords.length; i++) {
                        var lp = map.latLngToLayerPoint(L.latLng(coords[i][1], coords[i][0]));
                        if (prevPt) {
                            var d = pointToSegmentDistSq(pt, prevPt, lp);
                            if (d < minDistSq) minDistSq = d;
                        }
                        prevPt = lp;
                    }
                }
                return Math.sqrt(minDistSq);
            }

            // Finds every currently-visible route whose path passes within tolerance of latlng,
            // cheaply pre-filtered by each route's bounding box before doing the precise line test.
            function candidateRoutesAt(latlng) {
                var pt = map.latLngToLayerPoint(latlng);
                var tol = ROUTE_HIT_TOLERANCE_PX;
                var matches = [];
                Object.keys(hitLayersById).forEach(function (id) {
                    var hitLayer = hitLayersById[id];
                    if (!hitLayer || !map.hasLayer(hitLayer)) return;
                    var bounds = routeBoundsById[id];
                    if (!bounds) return;
                    var sw = map.latLngToLayerPoint(bounds.getSouthWest());
                    var ne = map.latLngToLayerPoint(bounds.getNorthEast());
                    var minX = Math.min(sw.x, ne.x) - tol, maxX = Math.max(sw.x, ne.x) + tol;
                    var minY = Math.min(sw.y, ne.y) - tol, maxY = Math.max(sw.y, ne.y) + tol;
                    if (pt.x < minX || pt.x > maxX || pt.y < minY || pt.y > maxY) return;
                    if (minLayerPointDistanceToGeometry(routesById[id].geometry, pt) <= tol) matches.push(id);
                });
                matches.sort(function (a, b) {
                    var pa = routesById[a].properties, pb = routesById[b].properties;
                    var na = leadingNumber(pa.short_name), nb = leadingNumber(pb.short_name);
                    if (na !== nb) return na - nb;
                    return pa.short_name.localeCompare(pb.short_name);
                });
                // A single route number (e.g. "753") is often split across several route_id shapes
                // — different directions/branches/patterns — which can all pass through the same
                // point. Those aren't meaningfully different choices for the user, so keep only the
                // first (by the sort above) route_id per unique route number + mode.
                var seenNumbers = {};
                var deduped = [];
                matches.forEach(function (id) {
                    var props = routesById[id].properties;
                    // Normalized to alphanumerics only (lowercased) since GTFS route_short_name
                    // values can carry stray/invisible characters that differ between a route's
                    // direction/pattern variants, which would otherwise defeat a naive dedup.
                    var key = String(props.short_name).toLowerCase().replace(/[^a-z0-9]/g, '');
                    if (seenNumbers[key]) return;
                    seenNumbers[key] = true;
                    deduped.push(id);
                });
                return deduped;
            }

            // Applies hover preview styling to exactly `ids` (removing it from anything no longer hovered)
            // and shows either the single-route tooltip or the multi-route list, following the cursor.
            function setRouteHoverState(ids, clientX, clientY) {
                if (currentHoverIds) {
                    currentHoverIds.forEach(function (id) {
                        if (ids.indexOf(id) === -1) unpreviewRoute(id);
                    });
                }
                ids.forEach(function (id) { previewRoute(id); });
                currentHoverIds = ids.length ? ids : null;
                routeHoverId = ids.length ? ids[0] : null;
                if (ids.length === 1) {
                    showRouteTooltip(ids[0], clientX, clientY);
                } else if (ids.length > 1) {
                    showMultiRouteTooltip(ids, clientX, clientY, false);
                } else {
                    hideRouteTooltip();
                }
                map.getContainer().style.cursor = ids.length ? 'pointer' : '';
            }

            function clearRouteHoverState() {
                if (currentHoverIds) {
                    currentHoverIds.forEach(function (id) { unpreviewRoute(id); });
                }
                currentHoverIds = null;
                routeHoverId = null;
                hideRouteTooltip();
                map.getContainer().style.cursor = '';
            }

            // Builds the multi-route tooltip content. In "pinned" (picker) mode the rows become
            // clickable buttons that select a route and close the popup; a close button is added too.
            function buildMultiRouteTooltip(el, ids, pinned) {
                el.innerHTML = '';
                var headerRow = document.createElement('div');
                headerRow.className = 'tt-multi-header-row';
                var header = document.createElement('div');
                header.className = 'tt-multi-header';
                header.textContent = ids.length + ' routes run here' + (pinned ? ' — pick one' : '');
                headerRow.appendChild(header);
                if (pinned) {
                    var closeBtn = document.createElement('button');
                    closeBtn.className = 'tt-picker-close';
                    closeBtn.type = 'button';
                    closeBtn.setAttribute('aria-label', 'Close');
                    closeBtn.textContent = '×';
                    closeBtn.addEventListener('click', function (evt) {
                        evt.stopPropagation();
                        closePicker();
                    });
                    headerRow.appendChild(closeBtn);
                }
                el.appendChild(headerRow);

                var combinedMin = combinedHeadwayMinutes(ids);
                if (combinedMin !== null) {
                    var combinedEl = document.createElement('div');
                    combinedEl.className = 'tt-multi-combined';
                    combinedEl.innerHTML = 'Service approx every <strong>' + Math.round(combinedMin) + ' min' + '</strong>';
                    el.appendChild(combinedEl);
                }

                var list = document.createElement('div');
                list.className = 'tt-multi-list';
                ids.forEach(function (id) {
                    var props = routesById[id].properties;
                    var freqEntry = freqEntryForRoute(props);
                    var val = periodValue(freqEntry, currentPeriod);
                    var row = document.createElement('div');
                    row.className = 'tt-row' + (pinned ? ' tt-row-pick' : '');
                    row.innerHTML = '<div class="tt-name">' +
                        '<span class="tt-badge" style="background:' + props.color + ';color:' + props.text_color + '">' + escapeHtmlGlobal(props.short_name) + '</span>' +
                        escapeHtmlGlobal(props.long_name) +
                        '</div>' +
                        '<div class="tt-value">' + escapeHtmlGlobal(PERIODS[currentPeriod].label) + ': <strong>' + escapeHtmlGlobal(fmtFreqValue(val)) + '</strong></div>';
                    if (pinned) {
                        row.tabIndex = 0;
                        row.setAttribute('role', 'button');
                        row.addEventListener('click', function (evt) {
                            evt.stopPropagation();
                            closePicker();
                            selectRoute(id, true);
                        });
                        row.addEventListener('keydown', function (evt) {
                            if (evt.key === 'Enter' || evt.key === ' ') {
                                evt.preventDefault();
                                evt.stopPropagation();
                                closePicker();
                                selectRoute(id, true);
                            }
                        });
                    }
                    list.appendChild(row);
                });
                el.appendChild(list);
            }

            function showMultiRouteTooltip(ids, clientX, clientY, pinned) {
                var el = document.getElementById('route-hover-tooltip');
                el.style.maxWidth = '300px';
                buildMultiRouteTooltip(el, ids, pinned);
                el.style.display = 'block';
                el.style.pointerEvents = pinned ? 'auto' : 'none';
                positionTooltipEl(el, clientX, clientY);
            }

            // Pins the multi-route tooltip open as an interactive picker; the user must click a row
            // (or dismiss it) before anything else on the map responds to clicks.
            function openPicker(ids, clientX, clientY) {
                if (currentHoverIds) {
                    currentHoverIds.forEach(function (id) {
                        if (ids.indexOf(id) === -1) unpreviewRoute(id);
                    });
                }
                ids.forEach(function (id) { previewRoute(id); });
                currentHoverIds = ids;
                pickerOpenIds = ids;
                routeHoverId = ids[0];
                showMultiRouteTooltip(ids, clientX, clientY, true);
                map.getContainer().style.cursor = 'pointer';
            }

            function closePicker() {
                if (!pickerOpenIds) return;
                if (currentHoverIds) {
                    currentHoverIds.forEach(function (id) { unpreviewRoute(id); });
                }
                currentHoverIds = null;
                pickerOpenIds = null;
                routeHoverId = null;
                hideRouteTooltip();
                map.getContainer().style.cursor = '';
            }

            function renderSa2Legend(metricKey) {
                var legendEl = document.getElementById('sa2-legend');
                var barEl = document.getElementById('sa2-gradient-bar');
                var minEl = document.getElementById('sa2-legend-min');
                var maxEl = document.getElementById('sa2-legend-max');
                var capEl = document.getElementById('sa2-legend-caption');

                if (!metricKey) {
                    legendEl.classList.remove('visible');
                    return;
                }
                var m = SA2_METRICS[metricKey];
                var stops = SA2_COLOR_STOPS[m.palette];
                barEl.style.background = 'linear-gradient(to right, ' + stops.join(', ') + ')';
                if (m.colorBy === 'percentile') {
                    var sorted = sa2MetricStats[metricKey];
                    var lo = (sorted && sorted.length) ? sorted[0] : m.domain[0];
                    var hi = (sorted && sorted.length) ? sorted[sorted.length - 1] : m.domain[1];
                    minEl.textContent = 'Lowest (' + sa2FormatValue(m.format, lo) + ')';
                    maxEl.textContent = 'Highest (' + sa2FormatValue(m.format, hi) + ')';
                    capEl.textContent = m.caption;
                } else {
                    minEl.textContent = sa2FormatValue(m.format, m.domain[0]);
                    maxEl.textContent = sa2FormatValue(m.format, m.domain[1]);
                    capEl.textContent = m.caption;
                }
                legendEl.classList.add('visible');
            }

            function updateSa2Display(metricKey) {
                currentSa2Metric = metricKey;
                renderSa2Legend(metricKey);
                if (!sa2Layer) return;
                sa2Layer.eachLayer(function (layer) {
                    var code = layer.feature.properties.SA2_CODE21;
                    layer.setStyle(sa2StyleForCode(code)(layer.feature));
                    if (metricKey) {
                        layer.unbindTooltip();
                        layer.bindTooltip(sa2TooltipHtml(metricKey, layer.feature.properties), {
                            sticky: true,
                            className: 'sa2-tooltip',
                            direction: 'top',
                            offset: [0, -6]
                        });
                    } else {
                        layer.unbindTooltip();
                    }
                });
            }

            function sa2MetricCardHtml(metricKey, props) {
                var m = SA2_METRICS[metricKey];
                var val = sa2MetricValue(metricKey, props);
                var hasVal = typeof val === 'number' && !isNaN(val);
                var color = hasVal ? sa2ColorForValue(metricKey, val) : '#5a6172';
                var fillPct = hasVal
                    ? Math.max(0, Math.min(1, (val - m.domain[0]) / (m.domain[1] - m.domain[0]))) * 100
                    : 0;
                var rank = hasVal ? sa2PercentileDisplay(metricKey, val) : null;
                var caption = hasVal
                    ? (rank !== null ? ordinal(rank) + ' percentile' : '')
                    : 'No data for this area';
                return '<div class="sa2-metric-card">' +
                    '<p class="sa2-metric-card-label">' + escapeHtml(m.shortLabel || m.label) + '</p>' +
                    '<p class="sa2-metric-value" style="color:' + color + '">' + escapeHtml(sa2FormatValue(m.format, val)) + '</p>' +
                    '<div class="sa2-metric-track"><div class="sa2-metric-fill" style="width:' + fillPct + '%;background:' + color + '"></div></div>' +
                    '<p class="sa2-metric-caption">' + escapeHtml(caption) + '</p>' +
                    '</div>';
            }

            function sa2SeifaCardHtml(props) {
                var score = props['SEIFA_Score'];
                var decile = props['SEIFA_Decile'];
                var hasScore = typeof score === 'number' && !isNaN(score);
                var hasDecile = typeof decile === 'number' && !isNaN(decile);
                var stops = SA2_COLOR_STOPS.seifa;
                var band = hasDecile ? seifaBandLabel(decile) : null;
                var markerPct = hasDecile ? ((decile - 1) / 9) * 100 : null;
                return '<div class="sa2-seifa-card">' +
                    '<div class="sa2-seifa-head">' +
                    '<span class="sa2-seifa-score">' + escapeHtml(hasScore ? Math.round(score).toLocaleString() : '—') + '</span>' +
                    '<span class="sa2-seifa-band">' + escapeHtml(band || 'No data') + (hasDecile ? ' · Decile ' + Math.round(decile) : '') + '</span>' +
                    '</div>' +
                    '<div class="sa2-decile-scale" style="background:linear-gradient(to right,' + stops.join(',') + ')">' +
                    (markerPct !== null ? '<div class="sa2-decile-marker" style="left:' + markerPct + '%"></div>' : '') +
                    '</div>' +
                    '<div class="sa2-decile-labels"><span>Most disadvantaged</span><span>Most advantaged</span></div>' +
                    '</div>';
            }

            function sa2StatCardHtml(metricKey, props) {
                var m = SA2_METRICS[metricKey];
                var val = sa2MetricValue(metricKey, props);
                var hasVal = typeof val === 'number' && !isNaN(val);
                var rank = hasVal ? sa2PercentileDisplay(metricKey, val) : null;
                var caption = hasVal && rank !== null ? ordinal(rank) + ' percentile' : 'No data';
                return '<div class="sa2-stat-card">' +
                    '<p class="sa2-stat-card-value">' + escapeHtml(hasVal ? Math.round(val).toLocaleString() : '—') + '</p>' +
                    '<p class="sa2-stat-card-label">' + escapeHtml(m.shortLabel || m.label) + '</p>' +
                    '<p class="sa2-stat-card-caption">' + escapeHtml(caption) + '</p>' +
                    '</div>';
            }

            function sa2ProfileHtml(props) {
                var html = '';
                html += '<p class="block-label">Transit access</p>';
                html += '<div class="sa2-metric-grid">' +
                    sa2MetricCardHtml('pt400', props) +
                    sa2MetricCardHtml('pt800hq', props) +
                    '</div>';

                html += '<p class="block-label">Socio-economic profile</p>';
                html += sa2SeifaCardHtml(props);

                html += '<p class="block-label">Population &amp; dwellings</p>';
                html += '<div class="sa2-stat-pair">' +
                    sa2StatCardHtml('population', props) +
                    sa2StatCardHtml('dwellings', props) +
                    '</div>';

                return html;
            }

            function renderSa2Detail(code) {
                var layer = sa2LayersByCode[code];
                if (!layer) return;
                var props = layer.feature.properties;

                detailEl.style.display = 'block';
                detailEl.innerHTML =
                    '<div style="display:flex;justify-content:flex-end;">' +
                    '<button class="detail-close-btn" id="sa2-back-btn" aria-label="Close SA2 details">×</button>' +
                    '</div>' +
                    '<h2 class="detail-title">' + escapeHtml(props.Area) + '</h2>' +
                    sa2ProfileHtml(props);

                document.getElementById('sa2-back-btn').addEventListener('click', clearSa2Selection);
            }

            function selectSa2(code) {
                if (activeId) {
                    activeId = null;
                    resetAllStyles();
                    updateUrl(null);
                }
                if (activeSa2Code && activeSa2Code !== code && sa2LayersByCode[activeSa2Code]) {
                    sa2LayersByCode[activeSa2Code].setStyle(sa2BaseStyleObj(sa2LayersByCode[activeSa2Code].feature));
                }
                activeSa2Code = code;
                var layer = sa2LayersByCode[code];
                if (layer) {
                    layer.setStyle(sa2ActiveStyleObj(layer.feature));
                    layer.bringToFront();
                    if (zoomOnClickEnabled) {
                        map.flyToBounds(layer.getBounds(), { paddingTopRight: [panelPad(), 40], paddingBottomLeft: [40, 40], duration: 0.6 });
                    }
                }
                document.getElementById('panel').style.display = 'flex';
                renderSa2Detail(code);
                updateSa2Url(code);
            }

            function clearSa2Selection() {
                if (activeSa2Code && sa2LayersByCode[activeSa2Code]) {
                    sa2LayersByCode[activeSa2Code].setStyle(sa2BaseStyleObj(sa2LayersByCode[activeSa2Code].feature));
                }
                if (hoveredSa2Code && hoveredSa2Code !== activeSa2Code && sa2LayersByCode[hoveredSa2Code]) {
                    sa2LayersByCode[hoveredSa2Code].setStyle(sa2BaseStyleObj(sa2LayersByCode[hoveredSa2Code].feature));
                }
                activeSa2Code = null;
                document.getElementById('panel').style.display = 'none';
                detailEl.style.display = 'none';
                detailEl.innerHTML = '';
                updateSa2Url(null);
            }

            function sa2NameOnlyTooltipHtml(props) {
                return '<div class="tt-name">' + escapeHtmlGlobal(props.Area || props.SA2_CODE21) + '</div>';
            }

            function showSa2Tooltip(code, clientX, clientY) {
                if (!hoverEffectsEnabled) return;
                var layer = sa2LayersByCode[code];
                if (!layer) return;
                var el = document.getElementById('sa2-hover-tooltip');
                el.innerHTML = currentSa2Metric
                    ? sa2TooltipHtml(currentSa2Metric, layer.feature.properties)
                    : sa2NameOnlyTooltipHtml(layer.feature.properties);
                el.style.display = 'block';
                positionTooltipEl(el, clientX, clientY);
            }

            function positionTooltipEl(el, clientX, clientY) {
                // Measures the element's actual rendered size (innerHTML must already be set)
                // so taller content, like a multi-route list, stays fully on-screen.
                var w = el.offsetWidth || 220;
                var h = el.offsetHeight || 60;
                var flipX = clientX > window.innerWidth - w - 24;
                el.style.left = flipX ? '' : (clientX + 16) + 'px';
                el.style.right = flipX ? (window.innerWidth - clientX + 16) + 'px' : '';
                var top = clientY - h - 16;
                if (top < 8) top = clientY + 16;
                if (top + h > window.innerHeight - 8) top = Math.max(8, window.innerHeight - h - 8);
                el.style.top = top + 'px';
                el.style.transform = '';
            }

            function positionSa2Tooltip(clientX, clientY) {
                positionTooltipEl(document.getElementById('sa2-hover-tooltip'), clientX, clientY);
            }

            function hideSa2Tooltip() {
                document.getElementById('sa2-hover-tooltip').style.display = 'none';
            }

            function showRouteTooltip(id, clientX, clientY) {
                if (!hoverEffectsEnabled) return;
                var el = document.getElementById('route-hover-tooltip');
                el.style.maxWidth = '240px';
                el.style.pointerEvents = 'none';
                el.innerHTML = routeTooltipHtml(id);
                el.style.display = 'block';
                positionTooltipEl(el, clientX, clientY);
            }

            function positionRouteTooltip(clientX, clientY) {
                positionTooltipEl(document.getElementById('route-hover-tooltip'), clientX, clientY);
            }

            function hideRouteTooltip() {
                var el = document.getElementById('route-hover-tooltip');
                el.style.display = 'none';
                el.style.pointerEvents = 'none';
            }

            function setupSa2Interaction() {
                var mapContainer = map.getContainer();
                var pendingEvent = null;
                var rafScheduled = false;

                function handleMove(latlng, clientX, clientY) {
                    if (!hoverEffectsEnabled) {
                        if (hoveredSa2Code && hoveredSa2Code !== activeSa2Code && sa2LayersByCode[hoveredSa2Code]) {
                            sa2LayersByCode[hoveredSa2Code].setStyle(sa2BaseStyleObj(sa2LayersByCode[hoveredSa2Code].feature));
                        }
                        hoveredSa2Code = null;
                        hideSa2Tooltip();
                        mapContainer.style.cursor = '';
                        return;
                    }

                    if (routeHoverId) {
                        // A route is being hovered — only the route should light up, so suppress SA2 hover feedback.
                        if (hoveredSa2Code && hoveredSa2Code !== activeSa2Code && sa2LayersByCode[hoveredSa2Code]) {
                            sa2LayersByCode[hoveredSa2Code].setStyle(sa2BaseStyleObj(sa2LayersByCode[hoveredSa2Code].feature));
                        }
                        hoveredSa2Code = null;
                        hideSa2Tooltip();
                        return;
                    }

                    var code = findSa2AtLatLng(latlng);

                    if (code === hoveredSa2Code) {
                        if (code) positionSa2Tooltip(clientX, clientY);
                        return;
                    }

                    if (hoveredSa2Code && hoveredSa2Code !== activeSa2Code && sa2LayersByCode[hoveredSa2Code]) {
                        sa2LayersByCode[hoveredSa2Code].setStyle(sa2BaseStyleObj(sa2LayersByCode[hoveredSa2Code].feature));
                    }

                    hoveredSa2Code = code;

                    if (code) {
                        if (code !== activeSa2Code && sa2LayersByCode[code]) {
                            sa2LayersByCode[code].setStyle(sa2HoverStyleObj(sa2LayersByCode[code].feature));
                            sa2LayersByCode[code].bringToFront();
                        }
                        showSa2Tooltip(code, clientX, clientY);
                        mapContainer.style.cursor = 'pointer';
                    } else {
                        hideSa2Tooltip();
                        mapContainer.style.cursor = '';
                    }
                }

                map.on('mousemove', function (e) {
                    pendingEvent = e;
                    if (rafScheduled) return;
                    rafScheduled = true;
                    requestAnimationFrame(function () {
                        rafScheduled = false;
                        if (!pendingEvent) return;
                        handleMove(pendingEvent.latlng, pendingEvent.originalEvent.clientX, pendingEvent.originalEvent.clientY);
                    });
                });

                map.on('mouseout', function () {
                    if (hoveredSa2Code && hoveredSa2Code !== activeSa2Code && sa2LayersByCode[hoveredSa2Code]) {
                        sa2LayersByCode[hoveredSa2Code].setStyle(sa2BaseStyleObj(sa2LayersByCode[hoveredSa2Code].feature));
                    }
                    hoveredSa2Code = null;
                    hideSa2Tooltip();
                    mapContainer.style.cursor = '';
                });

                map.on('click', function (e) {
                    if (pickerOpenIds) { closePicker(); return; }
                    var code = findSa2AtLatLng(e.latlng);
                    if (code) {
                        hideSa2Tooltip();
                        selectSa2(code);
                    } else {
                        if (activeSa2Code) clearSa2Selection();
                        if (activeId) clearSelection();
                    }
                });
            }

            document.getElementById('sa2-select').addEventListener('change', function () {
                updateSa2Display(this.value);
            });

            document.getElementById('dots-select').addEventListener('change', function () {
                updateDotsDisplay(this.value);
            });

            map.on('moveend', function () {
                if (currentDotsMetric) refreshDots();
            });

            document.getElementById('zoom-on-click-toggle-input').addEventListener('change', function () {
                zoomOnClickEnabled = this.checked;
            });

            document.getElementById('sa2-hover-toggle-input').addEventListener('change', function () {
                hoverEffectsEnabled = this.checked;
                if (!hoverEffectsEnabled) {
                    hideSa2Tooltip();
                    closePicker();
                    clearRouteHoverState();
                    if (hoveredSa2Code && hoveredSa2Code !== activeSa2Code && sa2LayersByCode[hoveredSa2Code]) {
                        sa2LayersByCode[hoveredSa2Code].setStyle(sa2BaseStyleObj(sa2LayersByCode[hoveredSa2Code].feature));
                    }
                    hoveredSa2Code = null;
                    map.getContainer().style.cursor = '';
                }
            });

            document.addEventListener('keydown', function (e) {
                if (e.key === 'Escape' && pickerOpenIds) closePicker();
            });

            var sa2Fetch = fetch(SA2_URL)
                .then(function (r) { if (!r.ok) throw new Error('sa2 http ' + r.status); return r.json(); })
                .then(function (fc) {
                    sa2Layer = L.geoJSON(fc, {
                        style: sa2StyleFor(currentSa2Metric),
                        interactive: false
                    }).addTo(map);

                    sa2Layer.eachLayer(function (layer) {
                        var code = layer.feature.properties.SA2_CODE21;
                        sa2LayersByCode[code] = layer;
                        sa2FeatureList.push({
                            code: code,
                            feature: layer.feature,
                            layer: layer,
                            bounds: layer.getBounds()
                        });
                    });

                    buildSa2MetricStats();

                    updateSa2Display(currentSa2Metric);
                    setupSa2Interaction();
                    if (currentDotsMetric) updateDotsDisplay(currentDotsMetric);

                    // deep-link support: ?sa2=213011343
                    var sa2Params = new URLSearchParams(window.location.search);
                    var wantedSa2 = sa2Params.get('sa2');
                    if (wantedSa2 && sa2LayersByCode[wantedSa2]) {
                        selectSa2(wantedSa2);
                    }
                })
                .catch(function (err) {
                    console.warn('Could not load SA2 background data:', err.message);
                    document.getElementById('sa2-control').style.display = 'none';
                });

            var freqFetch = fetch(FREQ_URL)
                .then(function (r) { if (!r.ok) throw new Error('freq http ' + r.status); return r.json(); })
                .catch(function (err) {
                    console.warn('Could not load frequency data:', err.message);
                    return {};
                });

            var routesFetch = fetch('routes.geojson')
                .then(function (r) { return r.json(); });

            Promise.all([routesFetch, freqFetch])
                .then(function (results) {
                    var fc = results[0];
                    var rawFreq = results[1] || {};
                    freqById = { bus: {}, tram: {} };
                    Object.keys(rawFreq).forEach(function (key) {
                        var entry = rawFreq[key];
                        var routeType = MODE_TYPE_TO_ROUTE_TYPE[entry && entry.mode_type];
                        if (!routeType) return; // unknown mode (e.g. train) — not drawn on this map
                        freqById[routeType][entry.route_number || key] = entry;
                    });

                    fc.features.forEach(function (f) {
                        routesById[f.properties.route_id] = f;
                    });

                    var geoLayer = L.geoJSON(fc, {
                        style: function (f) { return baseStyle(f.properties); },
                        onEachFeature: function (f, layer) {
                            densityLayersById[f.properties.route_id] = L.geoJSON(f, {
                                pane: 'densityPane',
                                style: densityStyle,
                                interactive: false
                            }).addTo(map);
                            layersById[f.properties.route_id] = layer;
                            layer.options.interactive = false;

                            // Invisible, much-wider line stacked on top of the visible route so the
                            // clickable/hoverable area is generous even for thin, low-frequency lines.
                            // Leaflet's canvas hit-testing uses the layer's own weight for tolerance
                            // regardless of its (zero) opacity, so this doesn't change how anything looks.
                            var hitLayer = L.geoJSON(f, {
                                style: function () {
                                    return {
                                        color: '#000',
                                        weight: 18,
                                        opacity: 0,
                                        lineCap: 'round',
                                        lineJoin: 'round',
                                        renderer: canvasRenderer
                                    };
                                }
                            }).addTo(map);
                            hitLayersById[f.properties.route_id] = hitLayer;
                            routeBoundsById[f.properties.route_id] = hitLayer.getBounds();

                            // Clicking/hovering this route's hit area finds ALL visible routes that pass
                            // through this exact point (not just this one) — see candidateRoutesAt above.
                            // That's what makes a high-frequency route fully covered by thinner, lower-
                            // frequency routes still selectable: it shows up as one of the candidates.
                            hitLayer.on('click', function (e) {
                                L.DomEvent.stopPropagation(e);
                                if (pickerOpenIds) { closePicker(); return; }
                                var candidates = candidateRoutesAt(e.latlng);
                                if (candidates.length > 1) {
                                    openPicker(candidates, e.originalEvent.clientX, e.originalEvent.clientY);
                                } else {
                                    selectRoute(candidates[0] || f.properties.route_id, true);
                                }
                            });
                            hitLayer.on('mouseover', function (e) {
                                if (!hoverEffectsEnabled || pickerOpenIds) return;
                                setRouteHoverState(candidateRoutesAt(e.latlng), e.originalEvent.clientX, e.originalEvent.clientY);
                            });
                            hitLayer.on('mousemove', function (e) {
                                if (!hoverEffectsEnabled || pickerOpenIds) return;
                                pendingRouteHoverEvent = e;
                                if (routeHoverRafScheduled) return;
                                routeHoverRafScheduled = true;
                                requestAnimationFrame(function () {
                                    routeHoverRafScheduled = false;
                                    if (!pendingRouteHoverEvent || pickerOpenIds) return;
                                    var ev = pendingRouteHoverEvent;
                                    setRouteHoverState(candidateRoutesAt(ev.latlng), ev.originalEvent.clientX, ev.originalEvent.clientY);
                                });
                            });
                            hitLayer.on('mouseout', function () {
                                if (pickerOpenIds) return;
                                clearRouteHoverState();
                            });
                        }
                    }).addTo(map);

                    fullBounds = geoLayer.getBounds();
                    updateRouteVisibility();
                    restackRoutesByFrequency();
                    renderList('');

                    // deep-link support: ?route=57
                    var params = new URLSearchParams(window.location.search);
                    var wanted = params.get('route');
                    if (wanted) {
                        var match = Object.keys(routesById).find(function (id) {
                            return routesById[id].properties.short_name === wanted;
                        });
                        if (match) selectRoute(match, true);
                    }
                })
                .catch(function (err) {
                    listEl.innerHTML = '<div class="empty-state">Couldn’t load route data.<br>' + escapeHtml(err.message) + '</div>';
                    console.error(err);
                });

        })();