window.blazorChartInterop = {
    chartRefs: {},

    registerChart: function (chartId, dotNetRef) {
        this.chartRefs[chartId] = dotNetRef;
    },

    unregisterChart: function (chartId) {
        delete this.chartRefs[chartId];
    },

    onZoomChanged: async function (containerId, zoomData) {
        const dotNetRef = this.chartRefs[containerId];
        if (dotNetRef) {
            try {
                await dotNetRef.invokeMethodAsync('HandleZoomChanged', zoomData);
            } catch (err) {
                console.error('Error calling HandleZoomChanged:', err);
            }
        } else {
            console.warn('No Blazor reference found for chart:', containerId);
        }
    },

    onReloadData: async function (containerId, zoomData) {
        const dotNetRef = this.chartRefs[containerId];
        if (dotNetRef) {
            try {
                await dotNetRef.invokeMethodAsync('HandleReloadData', zoomData);
            } catch (err) {
                console.error('Error calling HandleReloadData:', err);
            }
        } else {
            console.warn('No Blazor reference found for chart:', containerId);
        }
    },

    /**
     * Get an access token from the Blazor component for authenticated API calls.
     * @param {string} containerId - The chart container ID
     * @returns {Promise<{success: boolean, token: string|null, expiresAt: string|null, error: string|null}>}
     */
    getAccessToken: async function (containerId) {
        const dotNetRef = this.chartRefs[containerId];
        if (!dotNetRef) {
            console.warn('No Blazor reference found for chart:', containerId);
            return { success: false, token: null, expiresAt: null, error: 'No Blazor reference' };
        }

        try {
            const result = await dotNetRef.invokeMethodAsync('GetAccessToken');
            return result;
        } catch (err) {
            console.error('Error getting access token:', err);
            return { success: false, token: null, expiresAt: null, error: err.message };
        }
    }
};

window.d3Chart = {
    charts: {},
    resizeObservers: {},
    updateDebounceTimers: {},
    tokenCache: {},
    TOKEN_EXPIRY_BUFFER_MS: 60 * 1000,

    // ============== GERMAN DATE FORMATTERS ==============
    dateFormatters: {
        /**
         * Format: DD.MM.YYYY
         */
        dateOnly: function (date) {
            if (!date) return '-';
            const d = new Date(date);
            if (isNaN(d.getTime())) return '-';
            return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`;
        },

        /**
         * Format: DD.MM.YYYY HH:MM
         */
        dateTime: function (date) {
            if (!date) return '-';
            const d = new Date(date);
            if (isNaN(d.getTime())) return '-';
            return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        },

        /**
         * Format: HH:MM
         */
        timeOnly: function (date) {
            if (!date) return '-';
            const d = new Date(date);
            if (isNaN(d.getTime())) return '-';
            return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        },

        /**
         * Format: HH:MM:SS
         */
        timeWithSeconds: function (date) {
            if (!date) return '-';
            const d = new Date(date);
            if (isNaN(d.getTime())) return '-';
            return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
        },

        /**
         * Format: Mär 2024 (German month abbreviations)
         */
        monthYear: function (date) {
            if (!date) return '-';
            const d = new Date(date);
            if (isNaN(d.getTime())) return '-';
            const months = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];
            return `${months[d.getMonth()]} ${d.getFullYear()}`;
        },

        /**
         * Format: DD.MM
         */
        dayMonth: function (date) {
            if (!date) return '-';
            const d = new Date(date);
            if (isNaN(d.getTime())) return '-';
            return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}`;
        },

        /**
         * Format: DD.MM.YY
         */
        dayMonthYear: function (date) {
            if (!date) return '-';
            const d = new Date(date);
            if (isNaN(d.getTime())) return '-';
            return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getFullYear()).slice(-2)}`;
        }
    },

    // ============== ADAPTIVE X-AXIS CREATOR ==============
    /**
     * Creates an adaptive x-axis that adjusts tick format and interval based on
     * the visible time range. This provides optimal readability at any zoom level.
     *
     * @param {d3.ScaleTime} scale - The D3 time scale for the x-axis
     * @param {number} chartWidth - The width of the chart area in pixels
     * @returns {d3.Axis} - Configured D3 axis generator
     * @param {string|HTMLElement} container - The container holding your SVG chart
     * @param {HTMLElement} container - The container with the chart SVG
     * @param {string} type - "PNG", "JPEG", "SVG"
     *
     */

    createAdaptiveXAxis(scale, chartWidth) {
        const domain = scale.domain();
        const startTime = domain[0].getTime();
        const endTime = domain[1].getTime();

        const milliseconds = endTime - startTime;
        const seconds = milliseconds / 1000;
        const minutes = seconds / 60;
        const hours = minutes / 60;
        const days = hours / 24;

        const fmt = this.dateFormatters;
        let tickFormat, ticks;

        // Very short range: less than 1 hour - show HH:MM:SS
        if (hours <= 1) {
            tickFormat = d => fmt.timeWithSeconds(d);
            ticks = d3.timeMinute.every(Math.max(1, Math.ceil(minutes / 10)));
        }
        // Less than 6 hours - show HH:MM with minute ticks
        else if (hours <= 6) {
            tickFormat = d => fmt.timeOnly(d);
            ticks = d3.timeMinute.every(Math.max(5, Math.ceil(minutes / 12)));
        }
        // Less than 1 day - show HH:MM with hourly ticks
        else if (days <= 1) {
            tickFormat = d => fmt.timeOnly(d);
            ticks = d3.timeHour.every(Math.max(1, Math.ceil(hours / 12)));
        }
        // Less than 1 week - show DD.MM HH:MM
        else if (days <= 7) {
            tickFormat = d => fmt.dayMonth(d) + ' ' + fmt.timeOnly(d);
            ticks = d3.timeHour.every(Math.max(6, Math.ceil(hours / 14)));
        }
        // Less than 1 month - show DD.MM
        else if (days <= 31) {
            tickFormat = d => fmt.dayMonth(d);
            ticks = d3.timeDay.every(Math.max(1, Math.ceil(days / 10)));
        }
        // Less than 3 months - show DD.MM.YY with weekly ticks
        else if (days <= 90) {
            tickFormat = d => fmt.dayMonthYear(d);
            ticks = d3.timeWeek.every(Math.max(1, Math.ceil(days / 70)));
        }
        // Less than 1 year - show DD.MM.YY with monthly ticks
        else if (days <= 365) {
            tickFormat = d => fmt.dayMonthYear(d);
            ticks = d3.timeMonth.every(1);
        }
        // More than 1 year - show Mär 2024
        else {
            tickFormat = d => fmt.monthYear(d);
            ticks = d3.timeMonth.every(Math.max(1, Math.ceil(days / 365) * 2));
        }

        return d3.axisBottom(scale)
            .ticks(ticks)
            .tickFormat(tickFormat)
            .tickSizeOuter(0);
    },

    createSandwichMenu(containerId) {
        const chart = this.charts[containerId];
        if (!chart || !chart.data) return;

        // Remove any existing sandwich icon
        chart.svg.selectAll(".sandwich-menu").remove();
        // Remove any existing HTML menu
        const existingMenu = document.getElementById(`sandwich-menu-${containerId}`);
        if (existingMenu) existingMenu.remove();

        const legendPos = chart.lastConfig?.legendPosition || { x: chart.width - 150, y: 0 };
        const legendHeight = chart.data.length * 20;

        // Draw sandwich icon on top-level SVG
        const menuGroup = chart.svg.append("g")
            .attr("class", "sandwich-menu")
            .attr("transform", `translate(${legendPos.x}, ${legendPos.y + legendHeight + 10})`)
            .style("cursor", "pointer");

        const lineHeight = 3;
        const lineSpacing = 5;
        for (let i = 0; i < 3; i++) {
            menuGroup.append("rect")
                .attr("x", 0)
                .attr("y", i * (lineHeight + lineSpacing))
                .attr("width", 20)
                .attr("height", lineHeight)
                .attr("fill", "#333");
        }

        menuGroup.on("click", (event) => {
            event.stopPropagation();

            // Remove old menu if any
            const oldMenu = document.getElementById(`sandwich-menu-${containerId}`);
            if (oldMenu) oldMenu.remove();

            // Define menu options first
            const options = ["PNG", "JPEG", "SVG"];

            // Compute absolute position of icon in page
            const svgRect = chart.svg.node().getBoundingClientRect();
            const iconX = svgRect.left + legendPos.x;
            const iconY = svgRect.top + legendPos.y + legendHeight + 10;

            chart.svg.selectAll(".sandwich-menu-options").remove();

            // Create menu container using HTML overlay
            const menuDiv = document.createElement("div");
            menuDiv.id = `sandwich-menu-${containerId}`;
            menuDiv.style.position = "absolute";
            menuDiv.style.left = `${iconX}px`;
            menuDiv.style.top = `${iconY + 20}px`; // below icon
            menuDiv.style.background = "#fff";
            menuDiv.style.border = "1px solid #ccc";
            menuDiv.style.padding = "5px";
            menuDiv.style.boxShadow = "0 2px 5px rgba(0,0,0,0.3)";
            menuDiv.style.zIndex = 1000;

            // Add each option
            options.forEach(opt => {
                const item = document.createElement("div");
                item.textContent = opt;
                item.style.padding = "5px 10px";
                item.style.cursor = "pointer";
                item.onmouseover = () => item.style.background = "#eee";
                item.onmouseout = () => item.style.background = "#fff";
                item.onclick = () => {

                    this.exportChart(containerId, opt, "#ffffff");
                    menuDiv.remove();
                };
                menuDiv.appendChild(item);
            });

            document.body.appendChild(menuDiv);

            // Close menu when clicking outside
            const closeMenu = (e) => {
                if (!menuDiv.contains(e.target)) {
                    menuDiv.remove();
                    document.removeEventListener("click", closeMenu);
                }
            };
            document.addEventListener("click", closeMenu);
        });

    },

    exportChart(containerId, type = "PNG", backgroundColor = "#ffffff") {

        const chartContainer = document.getElementsByClassName(containerId)[0];
        if (!chartContainer) return;

        const svg = chartContainer.querySelector("svg");
        if (!svg) return;

        const serializer = new XMLSerializer();
        const svgString = serializer.serializeToString(svg);
        const blob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" });
        const url = URL.createObjectURL(blob);

        if (type === "SVG") {
            const a = document.createElement("a");
            a.href = url;
            a.download = "chart.svg";
            a.click();
            URL.revokeObjectURL(url);
        } else {
            const img = new Image();
            img.onload = function () {
                const canvas = document.createElement("canvas");
                canvas.width = svg.clientWidth || 500;
                canvas.height = svg.clientHeight || 300;
                const ctx = canvas.getContext("2d");

                if (type === "JPEG") {
                    // Fill background color
                    ctx.fillStyle = backgroundColor || "#ffffff";
                    ctx.fillRect(0, 0, canvas.width, canvas.height);
                }

                ctx.drawImage(img, 0, 0);

                canvas.toBlob(blob => {
                    const a = document.createElement("a");
                    a.href = URL.createObjectURL(blob);
                    a.download = `chart.${type.toLowerCase()}`;
                    a.click();
                }, `image/${type.toLowerCase()}`);
                URL.revokeObjectURL(url);
            };
            img.src = url;
        }
    },

    /**
     * Get a valid access token for the specified chart.
     * Uses caching to minimize token requests.
     * @param {string} containerId - The chart container ID
     * @returns {Promise<string|null>} The access token or null if unavailable
     */
    async getValidToken(containerId) {
        const cached = this.tokenCache[containerId];
        const now = new Date();

        if (cached && cached.token && cached.expiresAt) {
            const expiresAt = new Date(cached.expiresAt);
            const bufferTime = new Date(now.getTime() + this.TOKEN_EXPIRY_BUFFER_MS);

            if (expiresAt > bufferTime) {
                return cached.token;
            }
        }

        const tokenResult = await window.blazorChartInterop.getAccessToken(containerId);

        if (tokenResult && tokenResult.success && tokenResult.token) {
            this.tokenCache[containerId] = {
                token: tokenResult.token,
                expiresAt: tokenResult.expiresAt
            };
            return tokenResult.token;
        } else {
            console.warn('Failed to get access token for chart:', containerId, tokenResult?.error);
            delete this.tokenCache[containerId];
            return null;
        }
    },

    clearTokenCache(containerId) {
        if (containerId) {
            delete this.tokenCache[containerId];
        } else {
            this.tokenCache = {};
        }
    },

    /**
     * Fetch data from the API with proper authentication.
     * @param {object} config - The line chart configuration
     * @param {string} containerId - The chart container ID for token retrieval
     * @returns {Promise<Array>} The fetched data
     */
    async fetchDataFromAPI(config, containerId) {
        try {
            const token = await this.getValidToken(containerId);

            const headers = {
                'Content-Type': 'application/json'
            };

            if (token) {
                headers['Authorization'] = `Bearer ${token}`;
            } else {
                console.warn('Making API request without authentication token for chart:', containerId);
            }

            const response = await fetch('/interop/proxy/dataForLineChartConfig/', {
                method: 'POST',
                headers: headers,
                body: JSON.stringify(config),
            });

            if (response.status === 401) {
                console.warn('Received 401, clearing token cache and retrying...');
                this.clearTokenCache(containerId);

                const newToken = await this.getValidToken(containerId);
                if (newToken) {
                    const retryResponse = await fetch('/interop/proxy/dataForLineChartConfig/', {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json',
                            'Authorization': `Bearer ${newToken}`
                        },
                        body: JSON.stringify(config),
                    });

                    if (!retryResponse.ok) {
                        throw new Error(`HTTP error after retry! status: ${retryResponse.status}`);
                    }
                    return await retryResponse.json();
                } else {
                    throw new Error('Failed to refresh authentication token');
                }
            }

            if (!response.ok) {
                throw new Error(`HTTP error! status: ${response.status}`);
            }
            return await response.json();
        } catch (error) {
            console.error('Fetch operation failed:', error);
            throw error;
        }
    },

    prepareDataWithGaps(seriesData) {
        if (!seriesData || seriesData.length < 2) return seriesData;

        const result = [];
        const gaps = [];
        for (let i = 1; i < seriesData.length; i++) {
            const diff = new Date(seriesData[i].item1) - new Date(seriesData[i - 1].item1);
            if (diff > 0) gaps.push(diff);
        }
        if (gaps.length === 0) return seriesData;

        gaps.sort((a, b) => a - b);
        const medianGap = gaps[Math.floor(gaps.length / 2)];
        const threshold = medianGap * 10;

        result.push(seriesData[0]);
        for (let i = 1; i < seriesData.length; i++) {
            const current = new Date(seriesData[i].item1);
            const prev = new Date(seriesData[i - 1].item1);
            if (current - prev > threshold) {
                // Insert a gap point to break the line
                const gapDate = new Date(prev.getTime() + medianGap);
                result.push({ item1: gapDate.toISOString(), item2: null });
            }
            result.push(seriesData[i]);
        }
        return result;
    },

    initializeChart(containerId, lineChartConfig, lineChartNodeModel) {
        const container = document.getElementById(containerId);

        if (!container) {
            console.error('Container not found:', containerId);
            return;
        }

        if (!this.charts[containerId]) {
            this.charts[containerId] = this.createChartObject();
        }

        const chart = this.charts[containerId];

        chart.lastConfig = lineChartConfig;
        chart.lastConfigHash = this.getConfigHash(lineChartConfig);

        chart.isInitializing = true;

        d3.select(`#${containerId} svg`).remove();
        this.setupSVG(chart, containerId);
        this.updateDimensions(containerId, lineChartNodeModel);
        this.refreshBrush(containerId);
        if (lineChartConfig?.channelInfos?.length > 0) {
            this.fetchDataFromAPI(lineChartConfig, containerId).then((fetchedData) => {
                chart.data = fetchedData.map(s => ({ ...s, data: this.prepareDataWithGaps(s.data) }));
                chart.originalTimeExtent = this.getTimeExtent(chart.data);
                chart.currentTimeExtent = [...chart.originalTimeExtent];
                this.updateDimensions(containerId, lineChartNodeModel);
                this.renderChart(containerId, lineChartConfig);
                this.refreshBrush(containerId);
                chart.zoomTransform = d3.zoomIdentity;
                chart.hasBeenZoomed = false;

                chart.isInitializing = false;

                this.setupResizeObserver(containerId);
            }).catch((error) => {
                chart.isInitializing = false;
                this.showChartError(container, "Failed to load data");
                console.error("Data loading error:", error);
            });
        } else {
            chart.isInitializing = false;
        }
    },

    getConfigHash(config) {
        if (!config) return '';

        let hashString = '';

        if (config.channelInfos) {
            config.channelInfos.forEach(channel => {
                hashString += channel.dataElementId || '';
                if (channel.selectedData) {
                    channel.selectedData.forEach(data => {
                        hashString += data.name || '';
                        hashString += data.color || '';
                        hashString += data.lineWidth || '';
                        hashString += data.style || '';
                        hashString += data.icon || '';
                        hashString += data.plotType || '';
                    });
                }
            });
        }

        if (config.yAxisSettings) {
            hashString += config.yAxisSettings.singleAxis || '';
            hashString += config.yAxisSettings.customValues || '';
            hashString += config.yAxisSettings.withTooltip || '';
            hashString += config.yAxisSettings.WithTooltip || '';
            hashString += config.yAxisSettings.legendSettings || '';
        }

        return hashString;
    },

    setupResizeObserver(containerId) {
        const container = document.getElementById(containerId);
        if (!container) return;

        const chart = this.charts[containerId];
        if (!chart) return;

        if (this.resizeObservers[containerId]) {
            this.resizeObservers[containerId].disconnect();
        }

        let isFirstObservation = true;

        const resizeObserver = new ResizeObserver(entries => {
            if (isFirstObservation) {
                isFirstObservation = false;
                return;
            }

            if (chart.isInitializing) {
                return;
            }

            for (let entry of entries) {
                if (this.resizeTimeout) {
                    clearTimeout(this.resizeTimeout);
                }
                this.resizeTimeout = setTimeout(() => {
                    this.handleContainerResize(containerId);
                }, 150);
            }
        });

        resizeObserver.observe(container);
        this.resizeObservers[containerId] = resizeObserver;
    },

    handleContainerResize(containerId, lineChartNodeModel, explicitWidth, explicitHeight) {
        const chart = this.charts[containerId];

        if (!chart || !chart.data || !chart.lastConfig) {
            //console.warn('Cannot resize - chart not properly initialized:', containerId);
            return;
        }


        // Hide tooltip during resize
        this.hideTooltip(chart, containerId);

        const oldWidth = chart.width || chart.originalWidth;
        const oldHeight = chart.height;
        const currentZoomTransform = chart.zoomTransform;
        const hasZoom = chart.hasBeenZoomed && currentZoomTransform && currentZoomTransform.k !== 1;

        // Use explicit dimensions if provided
        if (lineChartNodeModel && lineChartNodeModel.width > 0 && lineChartNodeModel.height > 0) {
            this.updateDimensions(containerId, lineChartNodeModel);
        } else if (explicitWidth && explicitHeight && explicitWidth > 0 && explicitHeight > 0) {
            this.updateDimensionsExplicit(containerId, explicitWidth, explicitHeight);
        } else {
            this.updateDimensions(containerId, null);
        }

        const newWidth = chart.width || chart.originalWidth;
        const newHeight = chart.height;

        const widthChanged = Math.abs(oldWidth - newWidth) > 1;
        const heightChanged = Math.abs(oldHeight - newHeight) > 1;

        if (widthChanged || heightChanged) {
            chart.xScale.range([0, newWidth]);

            if (chart.lastConfig && !chart.lastConfig.yAxisSettings.singleAxis) {
                Object.values(chart.yScales).forEach(scale => scale.range([newHeight, 0]));
            } else {
                chart.combinedYScale.range([newHeight, 0]);
            }

            // Update x-axis with adaptive formatting
            const currentXScale = chart.hasBeenZoomed && chart.zoomTransform
                ? chart.zoomTransform.rescaleX(chart.xScale)
                : chart.xScale;

            if (chart.xAxisGroup) {
                chart.xAxisGroup
                    .attr("transform", `translate(0, ${newHeight})`)
                    .call(this.createAdaptiveXAxis(currentXScale, newWidth))
                    .selectAll("text")
                    .attr("font-size", "11px");
            }

            chart.chartGroup.selectAll(".y-axis").each(function () {
                const axisElement = d3.select(this);
                const className = this.className.baseVal;

                if (className.includes('y-axis-')) {
                    const seriesName = className.replace('y-axis y-axis-', '');
                    if (chart.yScales[seriesName]) {
                        const isLeftAxis = axisElement.attr("transform") === "translate(0, 0)";
                        const yAxis = isLeftAxis ?
                            d3.axisLeft(chart.yScales[seriesName]) :
                            d3.axisRight(chart.yScales[seriesName]);
                        axisElement.call(yAxis);

                        axisElement.select("text")
                            .attr("x", -newHeight / 2);
                    }
                } else {
                    axisElement.call(d3.axisLeft(chart.combinedYScale));
                }
            });

            chart.svg.select(`#clip-${containerId} rect`)
                .attr("width", newWidth)
                .attr("height", newHeight);

            if (chart.brush) {
                chart.brush.extent([[0, 0], [chart.width, chart.height]]);
                chart.brushGroup.call(chart.brush);
            }

            // Update tooltip overlay dimensions
            if (chart.tooltipOverlay) {
                chart.tooltipOverlay
                    .attr("width", newWidth)
                    .attr("height", newHeight);
            }

            if (hasZoom && widthChanged) {
                const scaledTransform = this.scaleZoomTransformForResize(
                    oldWidth,
                    newWidth,
                    currentZoomTransform
                );

                chart.zoomTransform = scaledTransform;

                const newXScale = scaledTransform.rescaleX(chart.xScale);
                this.renderWithZoom(chart, containerId, newXScale);

                chart.svg.call(chart.zoom.transform, scaledTransform);

                //console.log('Zoom preserved during resize');
            } else {
                this.updateVisualsPosition(chart, containerId);
            }
        }
    },

    updateDimensionsExplicit(containerId, width, height) {
        const chart = this.charts[containerId];
        const container = document.getElementById(containerId);

        if (!container) {
            console.error('Container not found in updateDimensionsExplicit:', containerId);
            return;
        }

        chart.originalWidth = width - chart.margin.left - chart.margin.right;
        chart.height = height - chart.margin.top - chart.margin.bottom;
        container.style.width = `${width}px`;
        container.style.height = `${height}px`;

        chart.width = chart.originalWidth;
        chart.chartGroup.attr("transform", `translate(${chart.margin.left},${chart.margin.top})`);

        const clipPath = chart.svg.select(`#clip-${containerId} rect`);
        if (!clipPath.empty()) {
            clipPath
                .attr("width", chart.width)
                .attr("height", chart.height);
        }
    },

    updateVisualsPosition(chart, containerId) {
        if (!chart?.data) return;

        // ---- 1) Single authoritative X scale ----
        const xScale = (chart.hasBeenZoomed && chart.zoomTransform)
            ? chart.zoomTransform.rescaleX(chart.xScale)
            : chart.xScale;

        // ---- 2) Update lines ----
        chart.linesGroup
            .selectAll(".line")
            .each(function (series) {

                const lineSel = d3.select(this);
                const seriesIndex = +lineSel.attr("data-series-index");

                // Skip hidden series
                if (chart.hiddenSeriesIndices?.has(seriesIndex)) {
                    lineSel
                        .style("display", "none")
                        .style("opacity", 0);
                    return;
                }

                const yScale =
                    chart.yScales[series.name] || chart.combinedYScale;

                const lineGenerator = d3.line()
                    .defined(d => d.item2 != null && !isNaN(d.item2))
                    .x(d => xScale(new Date(d.item1)))
                    .y(d => yScale(d.item2))
                    .curve(window.d3Chart.getInterpolationMethod(series.plotType));

                lineSel
                    .style("display", null)
                    .style("opacity", 1)
                    .transition()
                    .duration(120)
                    .attr("d", lineGenerator(series.data))
                    .style("stroke", series.color)
                    .style("stroke-width", series.lineWidth)
                    .attr("stroke-dasharray",
                        window.d3Chart.getStrokeDashArray(series)
                    );
            });

        // ---- 3) Update markers ----
        chart.markersGroup
            .selectAll(".marker")
            .each(function (d) {

                const markerSel = d3.select(this);
                const seriesIndex = +markerSel.attr("data-series-index");

                // Skip hidden series
                if (chart.hiddenSeriesIndices?.has(seriesIndex)) {
                    markerSel
                        .style("display", "none")
                        .style("opacity", 0);
                    return;
                }

                const series = chart.data[seriesIndex];
                if (!series) return;

                const yScale =
                    chart.yScales[series.name] || chart.combinedYScale;

                markerSel
                    .style("display", null)
                    .style("opacity", 1)
                    .transition()
                    .duration(120)
                    .attr(
                        "transform",
                        `translate(${xScale(new Date(d.item1))},${yScale(d.item2)})`
                    )
                    .style("fill", series.color);
            });
    },


    //updateVisualsPosition(chart, containerId) {
    //    if (!chart.data) return;

    //    const xScale = chart.hasBeenZoomed && chart.zoomTransform ?
    //        chart.zoomTransform.rescaleX(chart.xScale) : chart.xScale;

    //    chart.linesGroup.selectAll(".line")
    //        .each(function (d) {
    //            const series = d;
    //            const yScale = chart.yScales[series.name] || chart.combinedYScale;
    //            const lineGenerator = d3.line()
    //                .defined(d => d.item2 != null && !isNaN(d.item2)) // break line on missing
    //                .x(d => xScale(new Date(d.item1)))
    //                .y(d => yScale(d.item2))
    //                .curve(window.d3Chart.getInterpolationMethod(series.plotType));

    //            d3.select(this)
    //                .transition()
    //                .duration(150)
    //                .attr("d", lineGenerator(series.data));
    //        });

    //    chart.markersGroup.selectAll(".marker")
    //        .each(function (d) {
    //            const element = d3.select(this);
    //            const seriesName = this.className.baseVal.replace('marker marker-', '');
    //            const series = chart.data.find(s => s.name === seriesName);

    //            if (series) {
    //                const yScale = chart.yScales[series.name] || chart.combinedYScale;
    //                element
    //                    .transition()
    //                    .duration(150)
    //                    .attr("transform", `translate(${xScale(new Date(d.item1))},${yScale(d.item2)})`);
    //            }
    //        });
    //},

    setupTooltipOverlay(chart, containerId, lineChartConfig) {

        if (chart.width === 0 || chart.height === 0) {
            requestAnimationFrame(() =>
                this.setupTooltipOverlay(chart, containerId, lineChartConfig)
            );
            return;
        }

        chart.svg.selectAll(".tooltip-overlay").remove();

        chart.overlay = chart.svg
            .append("rect")
            .attr("class", "tooltip-overlay")
            .attr("x", 0)
            .attr("y", 0)
            .attr("width", chart.width)
            .attr("height", chart.height)
            .style("fill", "transparent")
            .style("pointer-events", "none")
            .lower();
        chart.svg.select(".x-brush .overlay")
            .on("mousemove", (event) => {
                this.handleTooltipMove(event, chart, containerId, lineChartConfig);
                chart.cursorLine.style("opacity", 1);
                if (chart.stemLine) chart.stemLine.style("opacity", 1);
            })
            .on("mouseleave", () => {
                chart.cursorLine.style("opacity", 0);
                if (chart.stemLine) chart.stemLine.style("opacity", 0);
                this.hideTooltip(chart, containerId);
            });

        //chart.overlay
        //    .on("mousemove", (event) => {
        //        this.handleTooltipMove(event, chart, containerId, lineChartConfig);
        //        chart.cursorLine.style("opacity", 1);
        //        if (chart.stemLine) chart.stemLine.style("opacity", 1);
        //    })
        //    .on("mouseleave", () => {
        //        chart.cursorLine.style("opacity", 0);
        //        if (chart.stemLine) chart.stemLine.style("opacity", 0);
        //        this.hideTooltip(chart, containerId);
        //    });
        //.on("mousemove.tooltip", (event) => {
        //    this.handleTooltipMove(event, chart, containerId, lineChartConfig);
        //})
        //.on("mouseleave.tooltip", () => {
        //    chart.cursorLine.style("opacity", 0);
        //    this.hideTooltip(chart, containerId);
        //});
    },

    findClosestPointAcrossAllSeries(chart, mouseX, mouseY, xScale, lineChartConfig) {
        if (!chart.data || chart.data.length === 0) return null;

        const PIXEL_THRESHOLD = 8; // adjust for sensitivity
        let closestSeries = null;
        let closestPoint = null;
        let minDist = Infinity;

        chart.data.forEach((series, idx) => {
            if (chart.hiddenSeriesIndices?.has(idx)) return;

            const yScale = lineChartConfig?.yAxisSettings?.singleAxis
                ? chart.combinedYScale
                : chart.yScales[series.name];

            series.data.forEach(d => {
                if (d.item2 == null || isNaN(d.item2)) return;
                const cx = xScale(new Date(d.item1));
                const cy = yScale(d.item2);
                const dx = mouseX - cx;
                const dy = mouseY - cy;
                const dist = Math.sqrt(dx * dx + dy * dy);

                if (dist < minDist && dx < PIXEL_THRESHOLD) {
                    minDist = dist;
                    closestPoint = d;
                    closestSeries = series;
                }
            });
        });

        return closestPoint ? { point: closestPoint, series: closestSeries } : null;
        //let closestSeries = null;
        //let closestPoint = null;
        //let minPixelDist = Infinity;
        //const pixelThreshold = 8; // only trigger tooltip if within ~8px horizontally

        //chart.data.forEach((series, index) => {
        //    if (chart.hiddenSeriesIndices?.has(index)) return;

        //    const yScale = lineChartConfig?.yAxisSettings?.singleAxis
        //        ? chart.combinedYScale
        //        : chart.yScales[series.name];
        //    if (!yScale) return;

        //    series.data.forEach(d => {
        //        const cx = xScale(new Date(d.item1));
        //        const cy = yScale(d.item2);
        //        const dx = Math.abs(mouseX - cx);
        //        const dy = Math.abs(mouseY - cy);
        //        const distance = Math.sqrt(dx * dx + dy * dy);

        //        if (distance < minPixelDist && dx < pixelThreshold) {
        //            minPixelDist = distance;
        //            closestPoint = d;
        //            closestSeries = series;
        //        }
        //    });
        //});

        //if (!closestPoint) return null;
        //return { point: closestPoint, series: closestSeries, distance: minPixelDist };
    },

    findClosestDataPoint(data, hoveredDate) {

        if (!data || data.length === 0) return null;

        let closest = null;
        let minDiff = Infinity;

        data.forEach(d => {
            if (d.item2 == null || isNaN(d.item2)) return;
            const diff = Math.abs(new Date(d.item1) - hoveredDate);
            if (diff < minDiff) {
                minDiff = diff;
                closest = d;
            }
        });

        return closest;
    },

    manageTooltipCircles(chart, containerId, lineChartConfig) {
        // Remove any old tooltip circles (legacy cleanup)
        chart.linesGroup.selectAll("[class*='tooltip-circle-']").remove();
    },

    updateVisualsComplete(chart, containerId, lineChartConfig) {
        if (!chart.data || !lineChartConfig) return;

        if (chart.isUpdatingVisuals) {
            return;
        }

        this.hideTooltip(chart, containerId);

        chart.isUpdatingVisuals = true;

        const xScale = chart.hasBeenZoomed && chart.zoomTransform ?
            chart.zoomTransform.rescaleX(chart.xScale) : chart.xScale;

        chart.linesGroup.selectAll(".line")
            .each(function (d) {
                const series = d;
                const seriesIndex = +d3.select(this).attr("data-series-index");

                // Skip if series is hidden
                if (chart.hiddenSeriesIndices?.has(seriesIndex)) {
                    return;
                }

                const yScale = chart.yScales[series.name] || chart.combinedYScale;

                const lineGenerator = d3.line()
                    .defined(d => d.item2 != null && !isNaN(d.item2))
                    .x(d => xScale(new Date(d.item1)))
                    .y(d => yScale(d.item2))
                    .curve(window.d3Chart.getInterpolationMethod(series.plotType));

                d3.select(this)
                    .transition()
                    .duration(150)
                    .attr("d", lineGenerator(series.data))
                    .style("stroke", series.color)
                    .style("stroke-width", series.lineWidth)
                    .attr("stroke-dasharray", window.d3Chart.getStrokeDashArray(series));
            });

        const needsMarkerRerender = this.checkIfMarkersChanged(chart, containerId);

        if (needsMarkerRerender) {
            chart.markersGroup.selectAll(".marker").remove();

            chart.data.forEach((series, index) => {
                // Skip if series is hidden
                if (chart.hiddenSeriesIndices?.has(index)) {
                    return;
                }

                if (series.icon && series.icon !== "none") {
                    const markerSymbol = this.markerShape(series.icon, 40);
                    const yScale = chart.yScales[series.name] || chart.combinedYScale;
                    const sanitizedName = this.sanitizeForCSS(series.name);

                    chart.markersGroup.selectAll(`.marker-${sanitizedName}-${index}`)
                        .data(series.data.filter(d => d.item2 != null && !isNaN(d.item2)))
                        .enter()
                        .append("path")
                        .attr("class", `marker marker-${sanitizedName}`)
                        .attr("data-series-index", index)
                        .attr("d", markerSymbol)
                        .attr("transform", d => `translate(${xScale(new Date(d.item1))},${yScale(d.item2)})`)
                        .style("fill", series.color)
                        .style("stroke", "none")
                        .style("opacity", 0)
                        .transition()
                        .duration(150)
                        .style("opacity", 1);
                }
            });
        } else {
            chart.markersGroup.selectAll(".marker")
                .each(function (d) {
                    const element = d3.select(this);
                    const seriesIndex = +element.attr("data-series-index");

                    // Skip if series is hidden
                    if (chart.hiddenSeriesIndices?.has(seriesIndex)) {
                        return;
                    }

                    const series = chart.data[seriesIndex];

                    if (series) {
                        const yScale = chart.yScales[series.name] || chart.combinedYScale;
                        element
                            .transition()
                            .duration(150)
                            .attr("transform", `translate(${xScale(new Date(d.item1))},${yScale(d.item2)})`)
                            .style("fill", series.color);
                    }
                });
        }

        this.renderLegend(containerId, lineChartConfig);

        setTimeout(() => {
            chart.isUpdatingVisuals = false;
        }, 200);
    },

    checkIfMarkersChanged(chart, containerId) {
        if (!chart.markerStates) {
            chart.markerStates = {};
        }

        let changed = false;
        chart.data.forEach(series => {
            const key = series.name;
            const currentIcon = series.icon || 'none';

            if (chart.markerStates[key] !== currentIcon) {
                changed = true;
                chart.markerStates[key] = currentIcon;
            }
        });

        return changed;
    },

    cleanupChart(containerId) {
        if (this.resizeObservers[containerId]) {
            this.resizeObservers[containerId].disconnect();
            delete this.resizeObservers[containerId];
        }

        if (this.updateDebounceTimers[containerId]) {
            clearTimeout(this.updateDebounceTimers[containerId]);
            delete this.updateDebounceTimers[containerId];
        }

        this.clearTokenCache(containerId);

        // Remove tooltip element
        d3.select(`#${containerId}-tooltip`).remove();

        if (this.charts[containerId]) {
            delete this.charts[containerId];
        }
    },

    createChartObject() {
        return {
            xScale: d3.scaleTime(),
            yScales: {},
            combinedYScale: d3.scaleLinear(),
            svg: null,
            chartGroup: null,
            linesGroup: null,
            markersGroup: null,
            xAxisGroup: null,
            yAxisGroups: {},
            data: null,
            originalTimeExtent: null,
            currentTimeExtent: null,
            margin: { top: 20, right: 100, bottom: 50, left: 60 },
            width: 0,
            height: 0,
            originalWidth: 0,
            zoom: null,
            zoomTransform: null,
            hasBeenZoomed: false,
            hasAnimatedLines: false,
            isLoading: false,
            isInitializing: false,
            isUpdatingVisuals: false,
            lastConfigHash: '',
            markerStates: {},
            tooltip: null,
            tooltipOverlay: null,
            hiddenSeriesIndices: new Set()
        };
    },

    /**
     * Sanitize a string for use in CSS class names
     * Replaces spaces and special characters with underscores
     */
    sanitizeForCSS(str) {
        if (!str) return 'unnamed';
        return str.toString().replace(/[^a-zA-Z0-9-]/g, '_');
    },

    /**
     * Get a unique identifier for a series based on its index in chart.data
     */
    getSeriesId(chart, series) {
        if (!chart.data) return -1;
        return chart.data.findIndex(s => s === series);
    },

    /**
     * Get series by its index
     */
    getSeriesByIndex(chart, index) {
        if (!chart.data || index < 0 || index >= chart.data.length) return null;
        return chart.data[index];
    },

    setupSVG(chart, containerId) {
        chart.svg = d3.select(`#${containerId}`)
            .append("svg")
            .style("width", "100%")
            .style("height", "100%");

        chart.chartGroup = chart.svg.append("g")
            .attr("transform", `translate(${chart.margin.left},${chart.margin.top})`);

        chart.svg.append("defs").append("clipPath")
            .attr("id", `clip-${containerId}`)
            .append("rect")
            .attr("width", 0)
            .attr("height", 0);

        chart.markersGroup = chart.chartGroup.append("g").attr("class", "markers");
        chart.linesGroup = chart.chartGroup.append("g").attr("class", "lines");
        chart.xAxisGroup = chart.chartGroup.append("g").attr("class", "x-axis");


        chart.brushGroup = chart.chartGroup.append("g")
            .attr("class", "x-brush")
            .style("pointer-events", "all");

        this.setupZoom(chart, containerId);
    },

    positionTooltip(tooltip, clientX, clientY) {

        const node = tooltip.node();
        if (!node) return;

        // Force visible BEFORE measuring
        tooltip.style("visibility", "visible");

        const padding = 12;

        const tooltipWidth = node.getBoundingClientRect().width;
        const tooltipHeight = node.getBoundingClientRect().height;

        let left = clientX + padding;
        let top = clientY + padding;

        const viewportWidth = document.documentElement.clientWidth;
        const viewportHeight = document.documentElement.clientHeight;

        // Flip horizontally
        if (left + tooltipWidth > viewportWidth) {
            left = clientX - tooltipWidth - padding;
        }

        // Flip vertically
        if (top + tooltipHeight > viewportHeight) {
            top = clientY - tooltipHeight - padding;
        }

        tooltip
            .style("left", `${left}px`)
            .style("top", `${top}px`);

        //console.log("TOOLTIP PLACED AT:", left, top);


    },


    handleTooltipMove(event, chart, containerId, lineChartConfig) {
        if (!chart.data) return;

        // Convert mouse to chartGroup coordinates
        const [mouseX, mouseY] = d3.pointer(event, chart.chartGroup.node());

        //console.log("MOUSE viewport:", event.clientX, event.clientY);
        //console.log("MOUSE chartGroup:", mouseX, mouseY);


        const xScale = chart.hasBeenZoomed && chart.zoomTransform
            ? chart.zoomTransform.rescaleX(chart.xScale)
            : chart.xScale;

        const result = this.findClosestPointAcrossAllSeries(chart, mouseX, mouseY, xScale, lineChartConfig);
        if (!result) {
            // hide tooltip if no close point
            chart.tooltip.style("visibility", "hidden");
            if (chart.cursorLine) chart.cursorLine.style("opacity", 0);
            if (chart.stemLine) chart.stemLine.style("opacity", 0);
            return;
        }

        const { point, series } = result;
        const yScale = lineChartConfig.yAxisSettings.singleAxis
            ? chart.combinedYScale
            : chart.yScales[series.name];

        const cx = xScale(new Date(point.item1));
        const cy = yScale(point.item2);


        //console.group("STEM DEBUG");

        //console.log("Mouse client:", event.clientX, event.clientY);
        //console.log("Mouse chartGroup:", mouseX, mouseY);

        //console.log("Point date:", point.item1);
        //console.log("Point value:", point.item2);

        //console.log("Computed cx, cy:", cx, cy);
        //console.log("Chart height:", chart.height);

        // Cursor line
        if (chart.cursorLine) {
            chart.cursorLine
                .attr("x1", cx)
                .attr("x2", cx)
                .attr("y1", 0)
                .attr("y2", chart.height)
                .style("opacity", 1);
        }

        if (chart.stemLine) {
            chart.stemLine
                .attr("x1", cx)
                .attr("x2", cx)
                .attr("y1", chart.height)
                .attr("y2", cy)
                .style("opacity", 1);
        }

        if (chart.cursorLine) {
            const n = chart.cursorLine.node();
            //console.log("Cursor AFTER:", {
            //    x1: n.getAttribute("x1"),
            //    x2: n.getAttribute("x2"),
            //    y1: n.getAttribute("y1"),
            //    y2: n.getAttribute("y2"),
            //    opacity: getComputedStyle(n).opacity
            //});
        }

        if (chart.stemLine) {
            const n = chart.stemLine.node();
            //console.log("Stem AFTER:", {
            //    x1: n.getAttribute("x1"),
            //    x2: n.getAttribute("x2"),
            //    y1: n.getAttribute("y1"),
            //    y2: n.getAttribute("y2"),
            //    opacity: getComputedStyle(n).opacity
            //});
        }

        console.groupEnd();


        // Update tooltip content
        this.updateTooltip(
            chart.tooltip,
            0, 0,
            new Date(point.item1),
            point.item2,
            series.color,
            series.name
        );

        // Position tooltip relative to SVG
        const svgRect = chart.svg.node().getBoundingClientRect();

        //console.log("TOOLTIP REAL RECT:", svgRect.left, svgRect.top);


        //this.positionTooltip(
        //    chart.tooltip,
        //    svgRect.left + cx,
        //    svgRect.top + cy
        //);

        this.positionTooltip(
            chart.tooltip,
            event.clientX,
            event.clientY
        );

        // make tooltip visible
        chart.tooltip.style("visibility", "visible");
    },

    setupBrush(chart, containerId) {
        const self = this;

        chart.brush = d3.brushX()
            .extent([[0, 0], [chart.width, chart.height]])
            .on("start", function (event) {
                if (event.sourceEvent) event.sourceEvent.stopPropagation();
            })
            .on("end", function (event) {
                if (!event.selection) return;

                const [x0, x1] = event.selection;

                // Calculate the new zoom transform based on the selection
                const k = chart.width / (x1 - x0);
                const tx = -x0 * k;
                const transform = d3.zoomIdentity.translate(tx, 0).scale(k);

                // Apply transform through zoom behavior
                chart.svg.transition().duration(750).call(chart.zoom.transform, transform);

                // Clear the brush selection
                chart.brushGroup.call(chart.brush.move, null);
            });

        // Apply brush
        chart.brushGroup.call(chart.brush).raise();

        // Make brush interactive
        chart.brushGroup.style("pointer-events", "all");
        chart.brushGroup.selectAll("rect").style("pointer-events", "all");
    },

    //setupBrush(chart, containerId) {

    //    const self = this;

    //    chart.brush = d3.brushX()
    //        .extent([[0, 0], [chart.width, chart.height]])
    //        .on("start", function (event) {
    //            if (event.sourceEvent) event.sourceEvent.stopPropagation();
    //        })
    //        .on("end", function (event) {

    //            if (!event.selection) return;

    //            const [x0, x1] = event.selection;

    //            const newDomain = [
    //                chart.xScale.invert(x0),
    //                chart.xScale.invert(x1)
    //            ];

    //            //console.log("Brush pixel selection:", x0, x1);
    //            //console.log("Mapped domain:", newDomain);
    //            //console.log("Original X scale domain:", chart.xScale.domain());

    //            const scale = chart.width / (x1 - x0);
    //            const translate = -x0;

    //            const transform = d3.zoomIdentity
    //                .translate(translate, 0)
    //                .scale(scale);

    //            // Apply transform through zoom behavior
    //            chart.svg.call(chart.zoom.transform, transform);


    //            //chart.currentTimeExtent = newDomain;
    //            //chart.hasBeenZoomed = true;

    //            //const newXScale = chart.xScale.copy().domain(newDomain).range([0, chart.width]);

    //            //self.renderWithZoom(chart, containerId, newXScale);

    //            //console.log("Rendering with X domain:", newXScale.domain());

    //            // Clear brush rectangle
    //            chart.brushGroup.call(chart.brush.move, null);

    //            // Notify Blazor
    //            self.notifyZoomEnd(containerId, newDomain);
    //        });

    //    // Apply brush
    //    chart.brushGroup.call(chart.brush).raise();

    //    // !Sehr IMPORTANT: brush must be interactive
    //    chart.brushGroup.style("pointer-events", "all");
    //    chart.brushGroup.selectAll("rect")
    //        .style("pointer-events", "all");
    //},

    refreshBrush(containerId) {
        const chart = this.charts[containerId];
        if (!chart || !chart.brush || !chart.brushGroup) return;

        chart.brush
            .extent([[0, 0], [chart.width, chart.height]]);

        chart.brushGroup.call(chart.brush).raise();
    },


    setupZoom(chart, containerId) {
        const self = this;

        chart.zoom = d3.zoom()
            .scaleExtent([0.1, 50])
            .on("start", () => {
                // Hide tooltip when zoom starts
                self.hideTooltip(chart, containerId);
                self.handleZoomStart(chart, containerId);
            })
            .on("zoom", (event) => this.handleZoom(event, chart, containerId))
            .on("end", () => this.handleZoomEnd(chart, containerId));

        // Disable default double-click zoom
        chart.svg.call(chart.zoom)
            .on("dblclick.zoom", null);

        chart.zoomTransform = d3.zoomIdentity;
        chart.hasBeenZoomed = false;

        this.addZoomControls(chart, containerId);
        this.setupBrush(chart, containerId);

        // Setup tooltip overlay (if used)
        if (chart.lastConfig) {
            self.setupTooltipOverlay(chart, containerId, chart.lastConfig);
        }

        chart.svg.on("dblclick", () => {
            this.resetZoom(chart, containerId);
        });

        if (chart.overlay) {
            chart.overlay.on("dblclick", () => {
                self.resetZoom(chart, containerId);
            });
        }
    },

    addZoomControls(chart, containerId) {
        const controls = chart.svg.append("g")
            .attr("class", "zoom-controls")
            .attr("transform", `translate(${chart.margin.left + 10}, ${chart.margin.top + 10})`);

        const resetButton = controls.append("g")
            .attr("class", "reset-zoom-btn")
            .style("cursor", "pointer")
            .on("click", () => this.resetZoom(chart, containerId));

        resetButton.append("rect")
            .attr("width", 80)
            .attr("height", 25)
            .attr("rx", 3)
            .style("fill", "#f8f9fa")
            .style("stroke", "#6c757d")
            .style("stroke-width", 1);

        resetButton.append("text")
            .attr("x", 40)
            .attr("y", 16)
            .attr("text-anchor", "middle")
            .style("font-size", "12px")
            .style("fill", "#495057")
            .text("Reset Zoom");

        chart.zoomInfo = controls.append("text")
            .attr("x", 90)
            .attr("y", 16)
            .style("font-size", "11px")
            .style("fill", "#6c757d")
            .text("");
    },

    handleZoomStart(chart, containerId) {
        chart.chartGroup.style("cursor", "grabbing");
        this.notifyUserInteractionStart(containerId);
    },

    flashUpdateIndicator(containerId) {
        const container = document.getElementById(containerId);
        if (!container) return;

        const chartCard = container.closest('.flash-enabled');
        if (!chartCard) {
            return;
        }

        container.classList.add('live-update-flash');

        setTimeout(() => {
            container.classList.remove('live-update-flash');
        }, 400);
    },

    getDataPointCount(containerId) {
        const chart = this.charts[containerId];
        if (!chart || !chart.data) return 0;

        return chart.data.reduce((sum, series) => sum + (series.data?.length || 0), 0);
    },

    getMemoryInfo(containerId) {
        const chart = this.charts[containerId];
        if (!chart || !chart.data) {
            return { total: 0, series: {} };
        }

        const seriesInfo = {};
        let total = 0;

        chart.data.forEach(series => {
            const count = series.data?.length || 0;
            seriesInfo[series.name] = count;
            total += count;
        });

        return { total, series: seriesInfo };
    },

    handleZoom(event, chart, containerId) {
        // Ignore zoom events triggered by the brush
        if (event.sourceEvent && event.sourceEvent.type === 'brush') return;

        const { transform } = event;
        chart.zoomTransform = transform;
        chart.hasBeenZoomed = true;

        const newXScale = transform.rescaleX(chart.xScale);

        // Clamp domain
        const tc = chart.lastConfig?.timeConfiguration;
        if (!tc) return;

        const min = new Date(tc.startDateTime);
        const max = new Date(tc.endDateTime);
        const d = newXScale.domain();
        const clampedDomain = [
            d[0] < min ? min : d[0],
            d[1] > max ? max : d[1]
        ];
        newXScale.domain(clampedDomain);
        chart.currentTimeExtent = clampedDomain;

        this.updateZoomInfo(chart);
        this.renderWithZoom(chart, containerId, newXScale);
    },

    handleZoomEnd(chart, containerId) {
        if (!chart) return;

        chart.chartGroup?.style("cursor", "default");

        this.storeZoomAsTimeRange(chart);

        if (chart.zoomTransform && chart.currentTimeExtent && chart.originalTimeExtent) {
            const zoomLevel = chart.zoomTransform.k;
            const timeSpan = chart.currentTimeExtent[1] - chart.currentTimeExtent[0];
            const originalTimeSpan = chart.originalTimeExtent[1] - chart.originalTimeExtent[0];
            const timeSpanRatio = timeSpan / originalTimeSpan;
        }

        if (chart.currentTimeExtent) {
            this.notifyZoomEnd(containerId, chart.currentTimeExtent);
        }

        this.notifyUserInteractionEnd(containerId);
    },

    updateZoomInfo(chart) {
        const timeSpan = chart.currentTimeExtent[1] - chart.currentTimeExtent[0];
        const originalTimeSpan = chart.originalTimeExtent[1] - chart.originalTimeExtent[0];
        const zoomFactor = originalTimeSpan / timeSpan;

        if (zoomFactor > 1.1) {
            chart.zoomInfo.text(`Zoom: ${zoomFactor.toFixed(1)}x`);
        } else {
            chart.zoomInfo.text("");
        }
    },

    //renderWithZoom(chart, containerId, newXScale) {
    //    // Use adaptive x-axis
    //    chart.xAxisGroup
    //        .transition()
    //        .duration(50)
    //        .call(this.createAdaptiveXAxis(newXScale, chart.width))
    //        .selectAll("text")
    //        .attr("font-size", "11px");

    //    //console.log("Inside renderWithZoom, X domain used:", newXScale.domain());

    //    chart.data.forEach(series => {
    //        //console.log(`Series ${series.name}, X points after scale:`,
    //            series.data.map(d => newXScale(new Date(d.item1)))
    //        /*);*/
    //    });

    //    chart.linesGroup.selectAll(".line")
    //        .each(function (d, i) {
    //            //console.log("Series object at renderWithZoom:", d);
    //        });


    //    chart.linesGroup.selectAll(".line")
    //        .transition()
    //        .duration(50)
    //        .attr("d", function (d) {
    //            const series = d;
    //            const yScale = chart.yScales[series.name] || chart.combinedYScale;
    //            const lineGenerator = d3.line()
    //                .defined(d => d.item2 != null && !isNaN(d.item2))
    //                .x(d => newXScale(new Date(d.item1)))
    //                .y(d => yScale(d.item2))
    //                .curve(window.d3Chart.getInterpolationMethod(series.plotType));
    //            return lineGenerator(series.data);
    //        });

    //    chart.markersGroup.selectAll(".marker")
    //        .transition()
    //        .duration(50)
    //        .attr("transform", function (d) {
    //            const seriesName = this.className.baseVal.replace('marker marker-', '');
    //            const series = chart.data.find(s => s.name === seriesName);

    //            if (series) {
    //                const yScale = chart.yScales[series.name] || chart.combinedYScale;
    //                return `translate(${newXScale(new Date(d.item1))},${yScale(d.item2)})`;
    //            }
    //            return `translate(${newXScale(new Date(d.item1))},${chart.combinedYScale(d.item2)})`;
    //        });
    //},

    renderWithZoom(chart, containerId, newXScale) {

        if (!chart || !newXScale) return;

        chart.xAxisGroup
            .call(this.createAdaptiveXAxis(newXScale, chart.width))
            .selectAll("text")
            .attr("font-size", "11px");

        this.updateVisualsPosition(chart, containerId);
    },
    onZoom(event, chart, containerId) {

        chart.hasBeenZoomed = true;
        chart.zoomTransform = event.transform;

        const newXScale = event.transform.rescaleX(chart.xScale);

        chart.currentTimeExtent = newXScale.domain();

        this.renderWithZoom(chart, containerId, newXScale);
    },

    resetZoom(chart, containerId) {
        chart.currentTimeExtent = [...chart.originalTimeExtent];
        chart.hasBeenZoomed = false;

        chart.zoomedTimeRange = {
            start: chart.originalTimeExtent[0],
            end: chart.originalTimeExtent[1]
        };

        chart.svg
            .transition()
            .duration(750)
            .call(chart.zoom.transform, d3.zoomIdentity);

        chart.hasBeenZoomed = false;
        chart.zoomTransform = d3.zoomIdentity;

        chart.zoomInfo.text("");
    },

    notifyUserInteractionStart(containerId) {
        const dotNetRef = window.blazorChartInterop?.chartRefs?.[containerId];
        if (dotNetRef) {
            try {
                dotNetRef.invokeMethodAsync('OnUserInteractionStarted');
            } catch (err) {
                // Silently ignore - method may not exist
            }
        }
    },

    notifyUserInteractionEnd(containerId) {
        const dotNetRef = window.blazorChartInterop?.chartRefs?.[containerId];
        if (dotNetRef) {
            try {
                dotNetRef.invokeMethodAsync('OnUserInteractionEnded');
            } catch (err) {
                // Silently ignore - method may not exist
            }
        }
    },

    async notifyZoomEnd(containerId, timeExtent) {
        if (window.blazorChartInterop && window.blazorChartInterop.onZoomChanged) {
            try {
                await window.blazorChartInterop.onZoomChanged(containerId, {
                    startTime: timeExtent[0].toISOString(),
                    endTime: timeExtent[1].toISOString()
                });
            } catch (error) {
                //console.error('Error notifying zoom change:', error);
            }
        } else {
            //console.warn('Blazor chart interop not available');
        }
    },

    async requestDataReload(containerId, timeExtent) {
        //console.log('Data reload requested not implemented:', containerId);
    },

    getTimeExtent(timeSeriesList) {
        if (!timeSeriesList || timeSeriesList.length === 0) return [new Date(), new Date()];

        const startTimes = timeSeriesList.map(series => new Date(series.startTime));
        const endTimes = timeSeriesList.map(series => new Date(series.endTime));

        return [d3.min(startTimes), d3.max(endTimes)];
    },

    showChartProgress(containerOrId, message = "Loading...") {
        const container = typeof containerOrId === 'string'
            ? document.getElementById(containerOrId)
            : containerOrId;

        if (!container) return;

        let progressIndicator = container.querySelector('.chart-progress');
        if (!progressIndicator) {
            progressIndicator = document.createElement("div");
            progressIndicator.className = 'chart-progress';
            progressIndicator.style.cssText = `
                position: absolute;
                top: 50%;
                left: 50%;
                transform: translate(-50%, -50%);
                background: rgba(255, 255, 255, 0.9);
                padding: 20px;
                border-radius: 8px;
                box-shadow: 0 2px 10px rgba(0,0,0,0.1);
                z-index: 1000;
                display: flex;
                align-items: center;
                gap: 10px;
            `;
            container.style.position = 'relative';
            container.appendChild(progressIndicator);
        }

        progressIndicator.innerHTML = `
            <div class="spinner" style="
                width: 20px;
                height: 20px;
                border: 2px solid #f3f3f3;
                border-top: 2px solid #3498db;
                border-radius: 50%;
                animation: spin 1s linear infinite;
            "></div>
            <span style="font-size: 14px; color: #333;">${message}</span>
        `;

        if (!document.querySelector('#chart-spinner-styles')) {
            const style = document.createElement('style');
            style.id = 'chart-spinner-styles';
            style.textContent = `
                @keyframes spin {
                    0% { transform: rotate(0deg); }
                    100% { transform: rotate(360deg); }
                }
            `;
            document.head.appendChild(style);
        }
    },

    hideChartProgress(containerOrId) {
        const container = typeof containerOrId === 'string'
            ? document.getElementById(containerOrId)
            : containerOrId;

        if (!container) return;

        const progressIndicator = container.querySelector('.chart-progress');
        if (progressIndicator) {
            progressIndicator.remove();
        }
    },

    showChartError(containerOrId, message) {
        const container = typeof containerOrId === 'string'
            ? document.getElementById(containerOrId)
            : containerOrId;

        if (!container) return;

        this.hideChartProgress(container);
        let errorIndicator = container.querySelector('.chart-error');
        if (!errorIndicator) {
            errorIndicator = document.createElement("div");
            errorIndicator.className = 'chart-error';
            errorIndicator.style.cssText = `
                position: absolute;
                top: 50%;
                left: 50%;
                transform: translate(-50%, -50%);
                background: rgba(255, 0, 0, 0.1);
                padding: 20px;
                border-radius: 8px;
                border: 1px solid #ff6b6b;
                color: #d63031;
                font-size: 14px;
                z-index: 1000;
            `;
            container.appendChild(errorIndicator);
        }
        errorIndicator.textContent = message;

        setTimeout(() => {
            if (errorIndicator.parentNode) {
                errorIndicator.remove();
            }
        }, 5000);
    },

    toggleLoadingIndicator(container, isLoading, message = "Loading...") {
        if (isLoading) {
            this.showChartProgress(container, message);
        } else {
            this.hideChartProgress(container);
        }
    },

    scaleZoomTransformForResize(oldWidth, newWidth, oldTransform) {
        if (!oldTransform || oldTransform.k === 1) {
            return oldTransform || d3.zoomIdentity;
        }
        if (oldWidth === newWidth || oldWidth === 0) {
            return oldTransform;
        }
        const widthRatio = newWidth / oldWidth;
        const scaledTransform = d3.zoomIdentity
            .translate(oldTransform.x * widthRatio, oldTransform.y)
            .scale(oldTransform.k);
        return scaledTransform;
    },

    updateDimensions(containerId, lineChartNodeModel) {
        const chart = this.charts[containerId];
        const container = document.getElementById(containerId);

        if (!container) {
            console.error('Container not found in updateDimensions:', containerId);
            return;
        }

        if (lineChartNodeModel != undefined) {
            chart.originalWidth = lineChartNodeModel.width - chart.margin.left - chart.margin.right;
            chart.height = lineChartNodeModel.height - chart.margin.top - chart.margin.bottom;
            container.style.width = `${lineChartNodeModel.width}px`;
            container.style.height = `${lineChartNodeModel.height}px`;
        } else {
            const containerRect = container?.getBoundingClientRect();
            chart.originalWidth = (containerRect?.width || 0) - chart.margin.left - chart.margin.right;
            chart.height = (containerRect?.height || 0) - chart.margin.top - chart.margin.bottom;
        }

        chart.width = chart.originalWidth;
        chart.chartGroup.attr("transform", `translate(${chart.margin.left},${chart.margin.top})`);

        const clipPath = chart.svg.select(`#clip-${containerId} rect`);
        if (!clipPath.empty()) {
            clipPath
                .attr("width", chart.width)
                .attr("height", chart.height);
        }
    },

    resize(containerId, lineChartNodeModel, lineChartConfig) {
        this.handleContainerResize(containerId, lineChartNodeModel);
    },

    resizeChart(containerId, explicitWidth, explicitHeight) {
        this.handleContainerResize(containerId, null, explicitWidth, explicitHeight);
    },

    markerShape: (() => {
        const shapes = {
            Circle: d3.symbolCircle,
            Square: d3.symbolSquare,
            Cross: d3.symbolCross,
            Plus: d3.symbolPlus,
            Diamond: d3.symbolDiamond
        };
        return (type, size) => d3.symbol().type(shapes[type] || shapes.Circle).size(size)();
    })(),

    updateProperties(containerId, lineChartConfig) {
        const chart = this.charts[containerId];
        if (chart == undefined || !chart.data) {
            console.warn('Cannot update properties - chart not initialized:', containerId);
            return;
        }

        try {
            lineChartConfig.channelInfos.forEach(channelInfo => {
                const { dataElementId, selectedData } = channelInfo;
                chart.data
                    .filter(dataItem => dataItem.dataChannelId === dataElementId)
                    .forEach(dataItem => {
                        const selectedItem = selectedData.find(s => s.name === dataItem.name);
                        if (selectedItem) Object.assign(dataItem, selectedItem);
                    });
            });
            this.renderChart(containerId, lineChartConfig);
        } catch (error) {
            console.error('Error updating properties:', error);
        }
    },

    updatePropertiesPreserveZoom(containerId, lineChartConfig) {
        const chart = this.charts[containerId];
        if (chart == undefined || !chart.data) {
            //console.warn('Cannot update properties - chart not initialized:', containerId);
            return;
        }

        const newConfigHash = this.getConfigHash(lineChartConfig);
        if (newConfigHash === chart.lastConfigHash) {
            //console.log('Config unchanged, skipping update');
            return;
        }
        chart.lastConfigHash = newConfigHash;

        if (this.updateDebounceTimers[containerId]) {
            clearTimeout(this.updateDebounceTimers[containerId]);
        }

        this.updateDebounceTimers[containerId] = setTimeout(() => {
            try {
                lineChartConfig.channelInfos.forEach(channelInfo => {
                    const { dataElementId, selectedData } = channelInfo;
                    chart.data
                        .filter(dataItem => dataItem.dataChannelId === dataElementId)
                        .forEach(dataItem => {
                            const selectedItem = selectedData.find(s => s.name === dataItem.name);
                            if (selectedItem) Object.assign(dataItem, selectedItem);
                        });
                });

                this.updateVisualsComplete(chart, containerId, lineChartConfig);
            } catch (error) {
                console.error('Error updating properties with zoom preservation:', error);
            } finally {
                delete this.updateDebounceTimers[containerId];
            }
        }, 50);
    },

    getInterpolationMethod: (() => {
        const methods = {
            hv: d3.curveStepBefore,
            vh: d3.curveStepAfter,
            spline: d3.curveBasis,
            hvh: d3.curveStep,
            linear: d3.curveLinear
        };
        return type => methods[type] || methods.linear;
    })(),

    createTooltip(containerId) {
        d3.select(`#${containerId}-tooltip`).remove();

        const tooltip = d3.select(document.body)
            .append("div")
            .attr("id", `${containerId}-tooltip`)
            .attr("class", "d3-chart-tooltip")
            .style("position", "absolute")
            .style("visibility", "hidden")
            .style("background-color", "rgba(255, 255, 255, 0.95)")
            .style("backdrop-filter", "blur(10px)")
            .style("border", "1px solid rgba(0, 0, 0, 0.2)")
            .style("border-radius", "8px")
            .style("padding", "12px 16px")
            .style("pointer-events", "none")
            .style("z-index", "1001")
            .style("box-shadow", "0 4px 20px rgba(0, 0, 0, 0.15)")
            .style("font-family", "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif")
            .style("font-size", "13px")
            .style("line-height", "1.4")
            .style("min-width", "180px")
            .style("left", "0px")
            .style("top", "0px");

        const container = document.getElementById(containerId);
        if (container && getComputedStyle(container).position === 'static') {
            container.style.position = 'relative';
        }

        return tooltip;
    },

    updateTooltip(tooltip, clientX, clientY, date, value, color, seriesName) {
        const fmt = this.dateFormatters;

        const formattedDate = fmt.dateOnly(date);
        const formattedTime = fmt.timeWithSeconds(date);
        const formattedValue = typeof value === 'number' ? value.toFixed(3) : value;

        tooltip.html(`
            <div style="font-weight: 600; color: ${color}; margin-bottom: 6px; display: flex; align-items: center;">
                <div style="width: 8px; height: 8px; background-color: ${color}; border-radius: 50%; margin-right: 8px;"></div>
                ${seriesName}
            </div>
            <div style="color: #666; font-size: 12px; margin-bottom: 2px;">${formattedDate}</div>
            <div style="color: #666; font-size: 12px; margin-bottom: 4px;">${formattedTime}</div>
            <div style="font-weight: 600; color: #333; font-size: 14px;">Wert: ${formattedValue}</div>
        `);

        tooltip.style("visibility", "visible");

        tooltip
            .style("border-left", `4px solid ${color}`);
    },

    hideTooltip(chart, containerId) {
        const tooltip = chart?.tooltip || d3.select(`#${containerId}-tooltip`);
        if (tooltip && !tooltip.empty()) {
            tooltip.style("visibility", "hidden");
        }
    },

    getActualTimeExtent(timeSeriesList) {
        const allDates = timeSeriesList.flatMap(series => series.data.map(d => new Date(d.item1)));
        if (allDates.length === 0) return [new Date(), new Date()]; // fallback
        return [new Date(Math.min(...allDates)), new Date(Math.max(...allDates))];
    },

    renderChart(containerId, lineChartConfig) {
        const chart = this.charts[containerId];
        if (!chart.data) {
            console.warn('Cannot render chart - no data:', containerId);
            return;
        }

        try {
            const container = document.getElementById(containerId);
            container.querySelector(`#${containerId}-status`)?.remove();

            const timeSeriesList = chart.data;
            const [startTimes, endTimes] = this.getActualTimeExtent(timeSeriesList);


            //const [startTimes, endTimes] = this.getTimeRanges(timeSeriesList);

            this.updateScales(chart, startTimes, endTimes, timeSeriesList, lineChartConfig);
            this.renderAxes(chart, timeSeriesList, lineChartConfig, containerId);

            if (!chart.tooltip) {
                chart.tooltip = this.createTooltip(containerId);
            }

            this.renderLines(chart, timeSeriesList, lineChartConfig, chart.tooltip, containerId);

            if (!chart.cursorLine) {
                chart.cursorLine = chart.chartGroup.append("line")
                    .attr("class", "cursor-line")
                    .style("stroke", "#888")
                    .style("stroke-width", 1)
                    .style("opacity", 0);
            }

            if (!chart.stemLine) {
                chart.stemLine = chart.chartGroup.append("line")
                    .attr("class", "stem-line")
                    .style("stroke", "#EE4B2B")
                    .style("stroke-width", 2)
                    .style("stroke-dasharray", "2,2")
                    .style("opacity", 0);
            }

            //chart.chartGroup
            //    .on("mousemove", (event) => {
            //        this.handleTooltipMove(event, chart, containerId, lineChartConfig);
            //    })
            //    .on("mouseleave", () => {
            //        chart.cursorLine.style("opacity", 0);
            //        if (chart.stemLine) chart.stemLine.style("opacity", 0);
            //        this.hideTooltip(chart, containerId);
            //    });

            this.renderMarkers(chart, timeSeriesList, lineChartConfig);
            this.renderLegend(containerId, lineChartConfig);
            //this.createSandwichMenu(containerId);
            this.updateZoomControls(chart);

        } catch (error) {
            console.error('Error rendering chart:', error);
            const container = document.getElementById(containerId);
            if (container) {
                this.showChartError(container, "Chart rendering failed");
            }
        }
    },

    updateZoomControls(chart) {
        const controls = chart.svg.select(".zoom-controls");
        if (!controls.empty()) {
            controls.attr("transform", `translate(${chart.margin.left + 10}, ${chart.margin.top + 10})`);
        }
    },

    getTimeRanges(timeSeriesList) {
        const startTimes = timeSeriesList.map(series => new Date(series.startTime));
        const endTimes = timeSeriesList.map(series => new Date(series.endTime));
        return [startTimes, endTimes];
    },

    updateScales(chart, startTimes, endTimes, timeSeriesList, lineChartConfig) {

        const tc =
            lineChartConfig.chartTimeConfiguration ??
            lineChartConfig.timeConfiguration;

        const start = new Date(tc.startDateTime);
        const end = new Date(tc.endDateTime);

        if (isNaN(start) || isNaN(end)) {
            throw new Error("Invalid startDate/endDate in lineChartConfig");
        }

        chart.xScale
            .range([0, chart.width])
            .domain([start, end]);

        //console.log("AFTER updateScales:", chart.xScale.domain());
        //console.log("XSCALE DOMAIN:", chart.xScale.domain());

        if (lineChartConfig && !lineChartConfig.yAxisSettings.singleAxis) {
            timeSeriesList.forEach((series) => {
                chart.yScales[series.name] = d3.scaleLinear()
                    .range([chart.height, 0])
                    .domain([series.minY, series.maxY]);
            });
        } else {
            if (lineChartConfig && lineChartConfig.yAxisSettings.customValues) {
                const minY = lineChartConfig.yAxisSettings.customYMin;
                const maxY = lineChartConfig.yAxisSettings.customYMax;

                chart.combinedYScale
                    .range([chart.height, 0])
                    .domain([minY, maxY]);
            } else {
                const minY = d3.min(timeSeriesList, series => series.minY);
                const maxY = d3.max(timeSeriesList, series => series.maxY);

                chart.combinedYScale
                    .range([chart.height, 0])
                    .domain([minY, maxY]);
            }
        }
    },

    renderAxes(chart, timeSeriesList, lineChartConfig, containerId) {


        chart.chartGroup.selectAll(".y-axis").remove();

        if (lineChartConfig && lineChartConfig.yAxisSettings && !lineChartConfig.yAxisSettings.singleAxis) {
            const axisSpacing = 60;
            let rightAxesCount = 0;

            chart.width = chart.originalWidth - ((timeSeriesList.length - 1) * axisSpacing);

            timeSeriesList.forEach((series, index) => {
                const sanitizedName = this.sanitizeForCSS(series.name);
                const yAxis = index === 0 ? d3.axisLeft(chart.yScales[series.name]) : d3.axisRight(chart.yScales[series.name]);
                const yAxisGroup = chart.chartGroup.append("g")
                    .attr("class", `y-axis y-axis-${sanitizedName}`)
                    .attr("data-series-index", index);

                if (index === 0) {
                    yAxisGroup.attr("transform", "translate(0, 0)");
                } else {
                    yAxisGroup.attr("transform", `translate(${chart.width + (rightAxesCount + 1) * axisSpacing}, 0)`);
                    rightAxesCount++;
                }

                yAxisGroup.call(yAxis)
                    .attr("color", series.color)
                    .call(g => g.selectAll(".tick line")
                        .attr("stroke", series.color))
                    .call(g => g.selectAll(".tick text")
                        .attr("fill", series.color));

                yAxisGroup.select(".domain")
                    .attr("stroke", series.color);

                yAxisGroup.append("text")
                    .attr("transform", index === 0 ? "rotate(-90)" : "rotate(-90)")
                    .attr("y", index === 0 ? -40 : -20)
                    .attr("x", -chart.height / 2)
                    .attr("dy", ".71em")
                    .style("text-anchor", "middle")
                    .style("fill", series.color)
                    .text(series.name);

                // Apply hidden state if series was previously hidden (using index)
                if (chart.hiddenSeriesIndices?.has(index)) {
                    yAxisGroup.style("opacity", 0);
                }
            });
        } else {
            const yAxis = d3.axisLeft(chart.combinedYScale);
            const yAxisGroup = chart.chartGroup.append("g")
                .attr("class", "y-axis")
                .call(yAxis);

            chart.width = chart.originalWidth;
        }

        // Set X scale range
        chart.xScale.range([0, chart.width]);

        // Use adaptive x-axis
        chart.xAxisGroup
            .attr("transform", `translate(0, ${chart.height})`)
            .call(this.createAdaptiveXAxis(chart.xScale, chart.width))
            .selectAll("text")
            .attr("font-size", "11px");

        if (lineChartConfig && lineChartConfig.yAxisSettings && !lineChartConfig.yAxisSettings.singleAxis) {
            Object.values(chart.yScales).forEach(scale => scale.range([chart.height, 0]));
        } else {
            chart.combinedYScale.range([chart.height, 0]);
        }

        chart.svg.select(`#clip-${containerId} rect`)
            .attr("width", chart.width)
            .attr("height", chart.height);
        if (chart.brush) {
            chart.brush.extent([[0, 0], [chart.width, chart.height]]);
            chart.brushGroup.call(chart.brush);
        }
    },
    animateLine(pathSelection) {

        pathSelection.each(function () {

            const path = d3.select(this);
            const totalLength = this.getTotalLength();

            path
                .attr("stroke-dasharray", totalLength)
                .attr("stroke-dashoffset", totalLength)
                .transition()
                .duration(1200)
                .ease(d3.easeCubicOut)
                .attr("stroke-dashoffset", 0);

        });
    },

    renderLines(chart, timeSeriesList, lineChartConfig, tooltip, containerId) {

        //console.log("BEFORE renderLines:", chart.xScale.domain());
        //console.log("Config start:", lineChartConfig.timeConfiguration.startDateTime);
        //console.log("First data:", d3.min(timeSeriesList.flatMap(s => s.data.map(d => new Date(d.item1)))));

        const tc =
            lineChartConfig.chartTimeConfiguration ??
            lineChartConfig.timeConfiguration;

        const start = new Date(tc.startDateTime);
        const end = new Date(tc.endDateTime);

        const clippedTimeSeriesList = timeSeriesList.map(series => ({
            ...series,
            //data: series.data.filter(d => {
            //    const t = new Date(d.item1);
            //    return t >= start && t <= end;
            //})
            data: series.data.slice()
        }));

        chart.linesGroup.selectAll(".line").remove();
        chart.linesGroup.selectAll("[class*='tooltip-circle-']").remove();

        if (lineChartConfig == undefined) {
            console.error('lineChartConfig is undefined in renderLines');
            return;
        }

        try {
            clippedTimeSeriesList.forEach((series, index) => {
                const isHidden = chart.hiddenSeriesIndices?.has(index);
                const sanitizedName = this.sanitizeForCSS(series.name);

                //const lineGenerator = d3.line()
                //    .x(d => chart.xScale(new Date(d.item1)))
                //    .y(d => (!lineChartConfig || lineChartConfig.yAxisSettings.singleAxis) ?
                //        chart.combinedYScale(d.item2) :
                //        chart.yScales[series.name](d.item2))
                //    .curve(this.getInterpolationMethod(series.plotType));

                const lineGenerator = d3.line()
                    .defined(d => d.item2 != null && !isNaN(d.item2)) // ensures only real points
                    .x(d => chart.xScale(new Date(d.item1)))
                    .y(d => (lineChartConfig?.yAxisSettings?.singleAxis
                        ? chart.combinedYScale(d.item2)
                        : chart.yScales[series.name](d.item2)))
                    .curve(this.getInterpolationMethod(series.plotType));


                const path = chart.linesGroup.append("path")
                    .datum(series)
                    .attr("class", `line line-${sanitizedName}`)
                    .attr("data-series-index", index)
                    .style("fill", "none")
                    .style("stroke", series.color)
                    .style("stroke-width", series.lineWidth)
                    .attr("stroke-dasharray", this.getStrokeDashArray(series))
                    .attr("clip-path", `url(#clip-${containerId})`)

                    .attr("d", d => lineGenerator(d.data))
                    .call(this.animateLine)
                    .style("display", isHidden ? "none" : null)
                    .style("opacity", isHidden ? 0 : 1);

                if (!chart.hasAnimatedLines) {
                    path.call(this.animateLine);
                }
            });
            chart.hasAnimatedLines = true;


            this.setupTooltipOverlay(chart, containerId, lineChartConfig);

        } catch (error) {
            console.error('Error rendering lines:', error);
        }
    },

    renderMarkers(chart, timeSeriesList, lineChartConfig) {
        chart.markersGroup.selectAll(".marker").remove();

        try {
            timeSeriesList.forEach((series, index) => {
                if (series.icon && series.icon !== "none") {
                    const isHidden = chart.hiddenSeriesIndices?.has(index);
                    const sanitizedName = this.sanitizeForCSS(series.name);
                    const markerSymbol = this.markerShape(series.icon, 40);

                    chart.markersGroup.selectAll(`.marker-${sanitizedName}-${index}`)
                        .data(series.data.filter(d => d.item2 != null && !isNaN(d.item2)))
                        .enter()
                        .append("path")
                        .attr("class", `marker marker-${sanitizedName}`)
                        .attr("data-series-index", index)
                        .attr("d", markerSymbol)
                        .attr("transform", d => `translate(${chart.xScale(new Date(d.item1))},${lineChartConfig.yAxisSettings.singleAxis ?
                            chart.combinedYScale(d.item2) :
                            chart.yScales[series.name](d.item2)
                            })`)
                        .style("fill", series.color)
                        .style("stroke", "none")
                        .style("display", isHidden ? "none" : null)
                        .style("opacity", isHidden ? 0 : 1);
                }
            });
        } catch (error) {
            console.error('Error rendering markers:', error);
        }
    },

    getStrokeDashArray: (() => {
        const dashTypes = {
            Dash: "5",
            Dot: "2"
        };
        return series => dashTypes[series.style] || "none";
    })(),

    updateMutedStyles(chart) {

        // Lines
        chart.linesGroup.selectAll(".line")
            .each(function () {
                const index = +d3.select(this).attr("data-series-index");

                if (chart.mutedSeriesIndices.has(index)) {
                    d3.select(this)
                        .style("opacity", 0.15)
                        .style("pointer-events", "none");
                } else {
                    d3.select(this)
                        .style("opacity", 1)
                        .style("pointer-events", "stroke");
                }
            });

        // Markers
        chart.markersGroup.selectAll(".marker")
            .each(function () {
                const index = +d3.select(this).attr("data-series-index");

                if (chart.mutedSeriesIndices.has(index)) {
                    d3.select(this)
                        .style("opacity", 0.15)
                        .style("pointer-events", "none");
                } else {
                    d3.select(this)
                        .style("opacity", 1)
                        .style("pointer-events", "all");
                }
            });
    },

    toggleSeriesVisibilityusingLegend(containerId, seriesIndex, lineChartConfig) {
        const chart = this.charts[containerId];

        if (!chart.mutedSeriesIndices) {
            chart.mutedSeriesIndices = new Set();
        }

        if (chart.mutedSeriesIndices.has(seriesIndex)) {
            chart.mutedSeriesIndices.delete(seriesIndex);
        } else {
            chart.mutedSeriesIndices.add(seriesIndex);
        }

        this.updateMutedStyles(chart);
        this.renderLegend(containerId, lineChartConfig);
    },

    getShortSeriesName(series) {
        if (!series.path) return "";

        const parts = series.path
            .split("/")
            .filter(p => p && p.trim() !== "");

        return parts.length ? parts[parts.length - 1] : "";
    },

    renderLegend(containerId, lineChartConfig) {
        const chart = this.charts[containerId];
        if (!chart || !chart.data) return;

        // Remove previous legend
        chart.chartGroup.selectAll(".legend").remove();

        const self = this;

        // Legend position defaults
        const legendPos = lineChartConfig?.legendPosition || { x: chart.width - 150, y: 0 };

        const legendData = chart.data.map((series, index) => ({
            series,
            index,
            name: series.name,
            color: series.color,
            path: series.path || ''
        }));

        const legend = chart.chartGroup.selectAll(".legend")
            .data(legendData)
            .enter()
            .append("g")
            .attr("class", "legend")
            .attr("data-series-index", d => d.index)
            .attr("transform", (d, i) => `translate(${legendPos.x}, ${legendPos.y + i * 20})`);

        // Color box
        legend.append("rect")
            .attr("x", 160)
            .attr("y", 4)
            .attr("width", 10)
            .attr("height", 10)
            .style("fill", d => d.color)
            .style("opacity", d => chart.mutedSeriesIndices?.has(d.index) ? 0.3 : 1)
            .style("cursor", "pointer")
            .on("click", function (event, d) {
                event.stopPropagation();
                self.toggleSeriesVisibilityusingLegend(containerId, d.index, lineChartConfig);
            });

        // Text label
        legend.append("text")
            .attr("x", 180)
            .attr("y", 10)
            .text(d => this.getShortSeriesName(d.series))
            .style("font-size", "12px")
            .style("cursor", "pointer")
            .style("text-decoration", d => chart.mutedSeriesIndices?.has(d.index) ? "line-through" : "none")
            .style("opacity", d => chart.mutedSeriesIndices?.has(d.index) ? 0.5 : 1)
            .on("click", function (event, d) {
                event.stopPropagation();
                self.toggleSeriesVisibilityusingLegend(containerId, d.index, lineChartConfig);
            });
    },

    /**
     * Toggle visibility of a series when clicking on legend
     */
    toggleSeriesVisibility(containerId, seriesIndex, lineChartConfig) {
        const chart = this.charts[containerId];
        if (!chart || !chart.data) return;

        // Validate index
        if (seriesIndex < 0 || seriesIndex >= chart.data.length) {
            console.warn('Invalid series index:', seriesIndex);
            return;
        }

        const series = chart.data[seriesIndex];

        // Initialize hiddenSeriesIndices set if needed
        if (!chart.hiddenSeriesIndices) {
            chart.hiddenSeriesIndices = new Set();
        }

        const isCurrentlyHidden = chart.hiddenSeriesIndices.has(seriesIndex);
        const shouldShow = isCurrentlyHidden;

        //console.log(`Toggle series ${seriesIndex} (${series.name}): ${isCurrentlyHidden ? 'showing' : 'hiding'}`);

        if (shouldShow) {
            chart.hiddenSeriesIndices.delete(seriesIndex);
        } else {
            chart.hiddenSeriesIndices.add(seriesIndex);
        }

        // Update line visibility using data-series-index attribute
        chart.linesGroup.selectAll(".line")
            .filter(function () {
                return +d3.select(this).attr("data-series-index") === seriesIndex;
            })
            .transition()
            .duration(200)
            .style("opacity", shouldShow ? 1 : 0)
            .on("end", function () {
                d3.select(this).style("display", shouldShow ? null : "none");
            });

        // Update markers visibility using data-series-index attribute
        chart.markersGroup.selectAll(".marker")
            .filter(function () {
                return +d3.select(this).attr("data-series-index") === seriesIndex;
            })
            .transition()
            .duration(200)
            .style("opacity", shouldShow ? 1 : 0)
            .on("end", function () {
                d3.select(this).style("display", shouldShow ? null : "none");
            });

        // Update Y-axis visibility (if separate axes) using data-series-index
        if (lineChartConfig && !lineChartConfig.yAxisSettings?.singleAxis) {
            chart.chartGroup.selectAll(".y-axis")
                .filter(function () {
                    return +d3.select(this).attr("data-series-index") === seriesIndex;
                })
                .transition()
                .duration(200)
                .style("opacity", shouldShow ? 1 : 0);
        }

        // Update legend appearance using data-series-index attribute
        const legendGroup = chart.chartGroup.selectAll(".legend")
            .filter(function () {
                return +d3.select(this).attr("data-series-index") === seriesIndex;
            });

        legendGroup.select("text")
            .classed("inactive", !shouldShow)
            .transition()
            .duration(200)
            .style("text-decoration", shouldShow ? "none" : "line-through")
            .style("opacity", shouldShow ? 1 : 0.5);

        legendGroup.select("rect")
            .transition()
            .duration(200)
            .style("opacity", shouldShow ? 1 : 0.3);

        // Hide tooltip if it was showing the now-hidden series
        if (!shouldShow) {
            this.hideTooltip(chart, containerId);
        }
    },

    updateChartData(containerId, newData, lineChartConfig) {
        const chart = this.charts[containerId];
        if (!chart) {
            console.error('Chart not found for data update:', containerId);
            return;
        }

        try {
            chart.data = newData.map(s => ({ ...s, data: this.prepareDataWithGaps(s.data) }));
            chart.isLoading = false;
            this.hideChartProgress(document.getElementById(containerId));

            const currentTransform = chart.zoomTransform || d3.zoomIdentity;
            this.renderChart(containerId, lineChartConfig);

            if (currentTransform.k !== 1 || currentTransform.x !== 0 || currentTransform.y !== 0) {
                chart.svg.call(chart.zoom.transform, currentTransform);
            }
        } catch (error) {
            console.error('Error updating chart data:', error);
        }
    },

    reinitializeChart(containerId, lineChartConfig) {
        const chart = this.charts[containerId];

        if (!chart) {
            console.warn('Chart not found for reinitialization:', containerId);
            return;
        }

        try {
            chart.lastConfig = lineChartConfig;

            // Preserve hidden series state (by index)
            const previousHiddenIndices = chart.hiddenSeriesIndices ? new Set(chart.hiddenSeriesIndices) : new Set();

            d3.select(`#${containerId} svg`).remove();
            this.setupSVG(chart, containerId);
            this.updateDimensions(containerId, null);

            // Restore hidden series state
            chart.hiddenSeriesIndices = previousHiddenIndices;

            if (lineChartConfig?.channelInfos?.length > 0) {
                this.fetchDataFromAPI(lineChartConfig, containerId).then((fetchedData) => {
                    chart.data = fetchedData.map(s => ({ ...s, data: this.prepareDataWithGaps(s.data) }));
                    chart.originalTimeExtent = this.getTimeExtent(chart.data);
                    chart.currentTimeExtent = [...chart.originalTimeExtent];
                    chart.hasBeenZoomed = false;
                    chart.zoomTransform = d3.zoomIdentity;
                    this.renderChart(containerId, lineChartConfig);
                }).catch((error) => {
                    const container = document.getElementById(containerId);
                    this.showChartError(container, "Failed to load data");
                    console.error("Data loading error:", error);
                });
            }
        } catch (error) {
            console.error('Error reinitializing chart:', error);
        }
    },

    clearChart(containerId) {
        const chart = this.charts[containerId];
        if (!chart) return;

        if (chart.linesGroup) chart.linesGroup.selectAll("*").remove();
        if (chart.markersGroup) chart.markersGroup.selectAll("*").remove();
        if (chart.chartGroup) chart.chartGroup.selectAll(".legend").remove();
        if (chart.xAxisGroup) chart.xAxisGroup.selectAll("*").remove();
        chart.chartGroup.selectAll(".y-axis").remove();
        chart.chartGroup.selectAll(".tooltip-overlay").remove();

        chart.data = null;
        chart.originalTimeExtent = null;
        chart.currentTimeExtent = null;
        chart.hasBeenZoomed = false;
        chart.zoomTransform = d3.zoomIdentity;
        chart.hiddenSeriesIndices = new Set();
        chart.tooltipOverlay = null;
    },

    storeZoomAsTimeRange(chart) {
        if (!chart || !chart.xScale) {
            console.warn('Cannot store zoom range - chart or xScale missing');
            return;
        }

        try {
            const transform = chart.zoomTransform || d3.zoomIdentity;
            const currentXScale = transform.rescaleX(chart.xScale);
            const domain = currentXScale.domain();

            if (domain && domain.length === 2 && domain[0] && domain[1]) {
                chart.zoomedTimeRange = {
                    start: new Date(domain[0]),
                    end: new Date(domain[1])
                };

            } else {
                console.warn('Invalid domain for storeZoomAsTimeRange:', domain);
            }
        } catch (error) {
            console.error('Error in storeZoomAsTimeRange:', error);
        }
    },

    calculateTransformFromTimeRange(timeRange, xScale, width) {
        if (!timeRange || !xScale) {
            return d3.zoomIdentity;
        }

        const originalDomain = xScale.domain();
        const originalStart = originalDomain[0].getTime();
        const originalEnd = originalDomain[1].getTime();
        const originalDuration = originalEnd - originalStart;

        const viewStart = new Date(timeRange.start).getTime();
        const viewEnd = new Date(timeRange.end).getTime();
        const viewDuration = viewEnd - viewStart;

        if (viewDuration <= 0 || originalDuration <= 0) {
            return d3.zoomIdentity;
        }

        const k = originalDuration / viewDuration;

        const viewStartPixel = xScale(new Date(timeRange.start));
        const x = -viewStartPixel * k;

        const transform = d3.zoomIdentity.translate(x, 0).scale(k);

        return transform;
    },

    async liveUpdateData(containerId, lineChartConfig, updateMode, newTimeExtent) {
        const chart = this.charts[containerId];

        if (!chart) {
            console.error('Chart not found for live update:', containerId);
            return { success: false, error: 'Chart not found', dataPoints: 0 };
        }

        if (!lineChartConfig?.channelInfos?.length) {
            console.warn('No channel infos in config for live update');
            return { success: false, error: 'No channel configuration', dataPoints: 0 };
        }

        try {
            const currentTransform = chart.zoomTransform || d3.zoomIdentity;
            const isZoomed = chart.hasBeenZoomed ||
                (currentTransform.k !== 1) ||
                (currentTransform.x !== 0);

            if (isZoomed && !chart.zoomedTimeRange && chart.xScale) {
                this.storeZoomAsTimeRange(chart);
            }

            const previousZoomedRange = chart.zoomedTimeRange ? {
                start: new Date(chart.zoomedTimeRange.start),
                end: new Date(chart.zoomedTimeRange.end)
            } : null;

            const previousTimeExtent = chart.originalTimeExtent ? [
                new Date(chart.originalTimeExtent[0]),
                new Date(chart.originalTimeExtent[1])
            ] : null;

            const hadZoom = isZoomed && previousZoomedRange;

            chart.lastConfig = lineChartConfig;

            const fetchedData = await this.fetchDataFromAPI(lineChartConfig, containerId);

            if (!fetchedData || fetchedData.length === 0) {
                console.warn('No data returned from API');
                return { success: false, error: 'No data returned', dataPoints: 0 };
            }

            chart.data = fetchedData.map(s => ({ ...s, data: this.prepareDataWithGaps(s.data) }));

            const totalDataPoints = chart.data.reduce((sum, series) => sum + (series.data?.length || 0), 0);

            const newExtent = this.getTimeExtent(chart.data);
            chart.originalTimeExtent = newExtent;

            this.updateScalesForLiveUpdate(chart, chart.data, lineChartConfig);

            if (hadZoom) {
                const newZoomedRange = this.calculateNewZoomedRange(
                    previousZoomedRange,
                    previousTimeExtent,
                    newExtent,
                    updateMode
                );

                chart.zoomedTimeRange = newZoomedRange;

                const newTransform = this.calculateTransformFromTimeRange(
                    chart.zoomedTimeRange,
                    chart.xScale,
                    chart.width
                );

                chart.zoomTransform = newTransform;
                chart.hasBeenZoomed = true;

                chart.currentTimeExtent = [
                    new Date(chart.zoomedTimeRange.start),
                    new Date(chart.zoomedTimeRange.end)
                ];

                chart.svg.call(chart.zoom.transform, newTransform);

            } else {
                chart.zoomTransform = d3.zoomIdentity;
                chart.hasBeenZoomed = false;
                chart.currentTimeExtent = [...newExtent];
                chart.zoomedTimeRange = {
                    start: newExtent[0],
                    end: newExtent[1]
                };
            }

            this.renderLiveUpdateWithClipping(chart, containerId, lineChartConfig);

            this.updateZoomInfo(chart);

            this.flashUpdateIndicator(containerId);

            return {
                success: true,
                dataPoints: totalDataPoints,
                error: null
            };

        } catch (error) {
            console.error('Error in liveUpdateData:', error);
            return { success: false, error: error.message, dataPoints: 0 };
        }
    },

    renderLiveUpdateWithClipping(chart, containerId, lineChartConfig) {
        if (!chart.data) {
            console.warn('No data to render in live update');
            return;
        }

        const xScale = chart.hasBeenZoomed && chart.zoomTransform
            ? chart.zoomTransform.rescaleX(chart.xScale)
            : chart.xScale;

        let clipRect = chart.svg.select(`#clip-${containerId} rect`);
        if (clipRect.empty()) {
            chart.svg.select("defs").append("clipPath")
                .attr("id", `clip-${containerId}`)
                .append("rect")
                .attr("width", chart.width)
                .attr("height", chart.height);
        } else {
            clipRect.attr("width", chart.width).attr("height", chart.height);
        }

        // Use adaptive x-axis
        chart.xAxisGroup
            .attr("transform", `translate(0, ${chart.height})`)
            .transition()
            .duration(200)
            .call(this.createAdaptiveXAxis(xScale, chart.width))
            .selectAll("text")
            .attr("font-size", "11px");

        this.updateYAxesForLiveUpdate(chart, lineChartConfig);

        this.updateLinesWithClipping(chart, xScale, lineChartConfig, containerId);

        this.updateMarkersWithClipping(chart, xScale, lineChartConfig, containerId);

        this.renderLegend(containerId, lineChartConfig);
    },

    updateLinesWithClipping(chart, xScale, lineChartConfig, containerId) {
        const self = this;
        const clipPath = `url(#clip-${containerId})`;

        chart.linesGroup.selectAll(".line").remove();

        chart.data.forEach((series, index) => {
            const isHidden = chart.hiddenSeriesIndices?.has(index);
            const sanitizedName = self.sanitizeForCSS(series.name);
            const yScale = chart.yScales[series.name] || chart.combinedYScale;
            const lineGenerator = d3.line()
                .defined(d => d.item2 != null && !isNaN(d.item2))
                .x(d => xScale(new Date(d.item1)))
                .y(d => yScale(d.item2))
                .curve(self.getInterpolationMethod(series.plotType));

            chart.linesGroup.append("path")
                .datum(series)
                .attr("class", `line line-${sanitizedName}`)
                .attr("data-series-index", index)
                .attr("clip-path", clipPath)
                .style("fill", "none")
                .style("stroke", series.color)
                .style("stroke-width", series.lineWidth)
                .attr("stroke-dasharray", self.getStrokeDashArray(series))
                .attr("d", lineGenerator(series.data))
                .style("display", isHidden ? "none" : null)
                .style("opacity", isHidden ? 0 : 1);
        });
    },

    updateMarkersWithClipping(chart, xScale, lineChartConfig, containerId) {
        const self = this;
        const clipPath = `url(#clip-${containerId})`;

        chart.markersGroup.selectAll(".marker").remove();

        chart.data.forEach((series, index) => {
            if (series.icon && series.icon !== "none") {
                const isHidden = chart.hiddenSeriesIndices?.has(index);
                const sanitizedName = self.sanitizeForCSS(series.name);
                const markerSymbol = self.markerShape(series.icon, 40);
                const yScale = chart.yScales[series.name] || chart.combinedYScale;

                const markerGroup = chart.markersGroup.append("g")
                    .attr("class", `marker-group-${sanitizedName}`)
                    .attr("clip-path", clipPath);

                markerGroup.selectAll(`.marker-${sanitizedName}-${index}`)
                    .data(series.data.filter(d => d.item2 != null && !isNaN(d.item2)))
                    .enter()
                    .append("path")
                    .attr("class", `marker marker-${sanitizedName}`)
                    .attr("data-series-index", index)
                    .attr("d", markerSymbol)
                    .attr("transform", d => `translate(${xScale(new Date(d.item1))},${yScale(d.item2)})`)
                    .style("fill", series.color)
                    .style("stroke", "none")
                    .style("display", isHidden ? "none" : null)
                    .style("opacity", isHidden ? 0 : 1);
            }
        });
    },

    calculateNewZoomedRange(previousRange, previousExtent, newExtent, updateMode) {
        if (!previousRange || !previousExtent || !newExtent) {
            console.warn('Missing data for calculateNewZoomedRange, using new extent');
            return {
                start: newExtent[0],
                end: newExtent[1]
            };
        }

        const prevStart = new Date(previousRange.start).getTime();
        const prevEnd = new Date(previousRange.end).getTime();
        const viewDuration = prevEnd - prevStart;

        const prevExtentStart = new Date(previousExtent[0]).getTime();
        const prevExtentEnd = new Date(previousExtent[1]).getTime();

        const newExtentStart = new Date(newExtent[0]).getTime();
        const newExtentEnd = new Date(newExtent[1]).getTime();

        if (updateMode === 'rolling') {
            const timeShift = newExtentEnd - prevExtentEnd;

            const newStart = new Date(prevStart + timeShift);
            const newEnd = new Date(prevEnd + timeShift);

            return {
                start: newStart,
                end: newEnd
            };

        } else if (updateMode === 'expand') {
            if (prevEnd < newExtentStart) {
                return {
                    start: new Date(newExtentStart),
                    end: new Date(newExtentStart + viewDuration)
                };
            }

            if (prevStart > newExtentEnd) {
                return {
                    start: new Date(newExtentEnd - viewDuration),
                    end: new Date(newExtentEnd)
                };
            }

            return {
                start: new Date(prevStart),
                end: new Date(prevEnd)
            };
        }

        return {
            start: new Date(prevStart),
            end: new Date(prevEnd)
        };
    },

    updateScalesForLiveUpdate(chart, timeSeriesList, lineChartConfig) {
        const [startTimes, endTimes] = this.getTimeRanges(timeSeriesList);

        chart.xScale.domain([
            new Date(lineChartConfig.startDate),
            new Date(lineChartConfig.endDate)
        ]);

        if (lineChartConfig && !lineChartConfig.yAxisSettings?.singleAxis) {
            timeSeriesList.forEach((series) => {
                if (!chart.yScales[series.name]) {
                    chart.yScales[series.name] = d3.scaleLinear().range([chart.height, 0]);
                }
                chart.yScales[series.name].domain([series.minY, series.maxY]);
            });
        } else {
            if (lineChartConfig?.yAxisSettings?.customValues) {
                chart.combinedYScale.domain([
                    lineChartConfig.yAxisSettings.customYMin,
                    lineChartConfig.yAxisSettings.customYMax
                ]);
            } else {
                const minY = d3.min(timeSeriesList, series => series.minY);
                const maxY = d3.max(timeSeriesList, series => series.maxY);
                chart.combinedYScale.domain([minY, maxY]);
            }
        }
    },

    renderLiveUpdate(chart, containerId, lineChartConfig) {
        if (!chart.data) {
            console.warn('No data to render in live update');
            return;
        }

        const xScale = chart.hasBeenZoomed && chart.zoomTransform
            ? chart.zoomTransform.rescaleX(chart.xScale)
            : chart.xScale;

        // Use adaptive x-axis
        chart.xAxisGroup
            .transition()
            .duration(200)
            .call(this.createAdaptiveXAxis(xScale, chart.width))
            .selectAll("text")
            .attr("font-size", "11px");

        this.updateYAxesForLiveUpdate(chart, lineChartConfig);

        this.updateLinesForLiveUpdate(chart, xScale, lineChartConfig, containerId);

        this.updateMarkersForLiveUpdate(chart, xScale, lineChartConfig);

        chart.svg.select(`#clip-${containerId} rect`)
            .attr("width", chart.width)
            .attr("height", chart.height);

        this.renderLegend(containerId, lineChartConfig);
    },

    updateYAxesForLiveUpdate(chart, lineChartConfig) {
        if (lineChartConfig && !lineChartConfig.yAxisSettings?.singleAxis) {
            chart.data.forEach((series, index) => {
                const sanitizedName = this.sanitizeForCSS(series.name);
                let yAxisGroup = chart.chartGroup.select(`.y-axis-${sanitizedName}`);
                if (yAxisGroup.empty()) {
                    yAxisGroup = chart.chartGroup.select(`.y-axis-${series.name}`);
                }

                if (!yAxisGroup.empty() && chart.yScales[series.name]) {
                    const isLeftAxis = yAxisGroup.attr("transform") === "translate(0, 0)";
                    const yAxis = isLeftAxis
                        ? d3.axisLeft(chart.yScales[series.name])
                        : d3.axisRight(chart.yScales[series.name]);
                    yAxisGroup.transition().duration(200).call(yAxis);

                    if (chart.hiddenSeriesIndices?.has(index)) {
                        yAxisGroup.style("opacity", 0);
                    }
                }
            });
        } else {
            const yAxisGroup = chart.chartGroup.select(".y-axis");
            if (!yAxisGroup.empty()) {
                yAxisGroup.transition().duration(200).call(d3.axisLeft(chart.combinedYScale));
            }
        }
    },

    updateLinesForLiveUpdate(chart, xScale, lineChartConfig, containerId) {
        const self = this;
        const lines = chart.linesGroup.selectAll(".line").data(chart.data, d => d.name);

        lines.each(function (series) {
            const seriesIndex = +d3.select(this).attr("data-series-index");
            const isHidden = chart.hiddenSeriesIndices?.has(seriesIndex);
            if (isHidden) return;

            const yScale = chart.yScales[series.name] || chart.combinedYScale;
            const lineGenerator = d3.line()
                .defined(d => d.item2 != null && !isNaN(d.item2))
                .x(d => xScale(new Date(d.item1)))
                .y(d => yScale(d.item2))
                .curve(self.getInterpolationMethod(series.plotType));

            d3.select(this)
                .transition()
                .duration(200)
                .attr("d", lineGenerator(series.data))
                .style("stroke", series.color)
                .style("stroke-width", series.lineWidth)
                .attr("stroke-dasharray", self.getStrokeDashArray(series));
        });

        const self2 = this;
        lines.enter()
            .append("path")
            .attr("class", d => `line line-${self2.sanitizeForCSS(d.name)}`)
            .attr("data-series-index", (d, i) => chart.data.indexOf(d))
            .attr("clip-path", `url(#clip-${containerId})`)
            .style("fill", "none")
            .each(function (series) {
                const seriesIndex = chart.data.indexOf(series);
                const isHidden = chart.hiddenSeriesIndices?.has(seriesIndex);
                const yScale = chart.yScales[series.name] || chart.combinedYScale;
                const lineGenerator = d3.line()
                    .defined(d => d.item2 != null && !isNaN(d.item2))
                    .x(d => xScale(new Date(d.item1)))
                    .y(d => yScale(d.item2))
                    .curve(self2.getInterpolationMethod(series.plotType));

                d3.select(this)
                    .attr("d", lineGenerator(series.data))
                    .style("stroke", series.color)
                    .style("stroke-width", series.lineWidth)
                    .attr("stroke-dasharray", self2.getStrokeDashArray(series))
                    .style("display", isHidden ? "none" : null)
                    .style("opacity", isHidden ? 0 : 1);
            });

        lines.exit().remove();
    },

    updateMarkersForLiveUpdate(chart, xScale, lineChartConfig) {
        chart.markersGroup.selectAll(".marker").remove();

        const self = this;
        chart.data.forEach((series, index) => {
            if (series.icon && series.icon !== "none") {
                const isHidden = chart.hiddenSeriesIndices?.has(index);
                const sanitizedName = self.sanitizeForCSS(series.name);
                const markerSymbol = self.markerShape(series.icon, 40);
                const yScale = chart.yScales[series.name] || chart.combinedYScale;

                chart.markersGroup.selectAll(`.marker-${sanitizedName}-${index}`)
                    .data(series.data.filter(d => d.item2 != null && !isNaN(d.item2)))
                    .enter()
                    .append("path")
                    .attr("class", `marker marker-${sanitizedName}`)
                    .attr("data-series-index", index)
                    .attr("d", markerSymbol)
                    .attr("transform", d => `translate(${xScale(new Date(d.item1))},${yScale(d.item2)})`)
                    .style("fill", series.color)
                    .style("stroke", "none")
                    .style("display", isHidden ? "none" : null)
                    .style("opacity", isHidden ? 0 : 1)
                    .transition()
                    .duration(200)
                    .style("opacity", isHidden ? 0 : 1);
            }
        });
    }
};
