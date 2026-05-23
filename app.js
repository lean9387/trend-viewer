const channels = [
  { key: "temperature", label: "온도", unit: "°C", color: "#c43d3d" },
  { key: "current", label: "전류", unit: "", color: "#16735f" },
  { key: "pressure", label: "압력", unit: "", color: "#6352b6" },
];

const state = {
  fileName: "",
  values: [],
  series: channels.reduce((acc, channel) => ({ ...acc, [channel.key]: [] }), {}),
  rows: [],
  view: { start: 0, end: 1 },
  drag: null,
};

const els = {
  fileInput: document.querySelector("#fileInput"),
  fileMeta: document.querySelector("#fileMeta"),
  samplesPerHour: document.querySelector("#samplesPerHour"),
  scale: document.querySelector("#scale"),
  marker: document.querySelector("#marker"),
  layoutMode: document.querySelector("#layoutMode"),
  blockSize: document.querySelector("#blockSize"),
  zeroAsMissing: document.querySelector("#zeroAsMissing"),
  chart: document.querySelector("#chart"),
  emptyState: document.querySelector("#emptyState"),
  tooltip: document.querySelector("#tooltip"),
  dataRows: document.querySelector("#dataRows"),
  downloadCsv: document.querySelector("#downloadCsv"),
  resetView: document.querySelector("#resetView"),
  showQr: document.querySelector("#showQr"),
  closeQr: document.querySelector("#closeQr"),
  qrModal: document.querySelector("#qrModal"),
  tempStat: document.querySelector("#tempStat"),
  currentStat: document.querySelector("#currentStat"),
  pressureStat: document.querySelector("#pressureStat"),
  durationStat: document.querySelector("#durationStat"),
};

const ctx = els.chart.getContext("2d");

function getSettings() {
  const samplesPerHour = Math.max(1, Number(els.samplesPerHour.value) || 600);
  const scale = Math.max(0.0001, Number(els.scale.value) || 10);
  const markerText = els.marker.value.trim().replace(/^0x/i, "");
  const marker = Number.parseInt(markerText || "2828", 16);
  const blockSize = Math.max(1, Number(els.blockSize.value) || 60);
  return {
    samplesPerHour,
    secondsPerSample: 3600 / samplesPerHour,
    scale,
    marker,
    blockSize,
    zeroAsMissing: els.zeroAsMissing.checked,
    layoutMode: els.layoutMode.value,
  };
}

function readUInt16LE(buffer) {
  const view = new DataView(buffer);
  const count = Math.floor(buffer.byteLength / 2);
  const values = new Array(count);
  for (let i = 0; i < count; i += 1) {
    values[i] = view.getUint16(i * 2, true);
  }
  return values;
}

function parseValues() {
  const settings = getSettings();
  const series = channels.reduce((acc, channel) => ({ ...acc, [channel.key]: [] }), {});

  if (settings.layoutMode === "interleaved") {
    for (let i = 0; i + 2 < state.values.length; i += 3) {
      channels.forEach((channel, offset) => {
        pushValue(series[channel.key], state.values[i + offset], settings);
      });
    }
  } else if (settings.layoutMode === "contiguous") {
    const perChannel = Math.floor(state.values.length / 3);
    channels.forEach((channel, channelIndex) => {
      const start = perChannel * channelIndex;
      const end = channelIndex === 2 ? state.values.length : start + perChannel;
      for (let i = start; i < end; i += 1) {
        pushValue(series[channel.key], state.values[i], settings);
      }
    });
  } else if (settings.layoutMode === "single") {
    state.values.forEach((value) => pushValue(series.temperature, value, settings));
  } else {
    const blockSpan = settings.blockSize + 1;
    const blockCount = Math.ceil(state.values.length / blockSpan);
    for (let block = 0; block < blockCount; block += 1) {
      const channel = channels[block % channels.length];
      const base = block * blockSpan;
      for (let j = 0; j < settings.blockSize && base + j < state.values.length; j += 1) {
        pushValue(series[channel.key], state.values[base + j], settings);
      }
    }
  }

  state.series = series;
  state.rows = makeRows(series, settings.secondsPerSample);
  state.view = { start: 0, end: Math.max(1, state.rows.length - 1) };
  renderAll();
}

function loadValues(values, fileName = "trend.bin", byteLength = values.length * 2) {
  state.fileName = fileName;
  state.values = [...values];
  els.fileMeta.textContent = `${fileName} · ${byteLength.toLocaleString("ko-KR")} bytes · ${state.values.length.toLocaleString("ko-KR")} samples`;
  parseValues();
}

function pushValue(target, raw, settings) {
  if (raw === settings.marker) return;
  target.push(raw === 0 && settings.zeroAsMissing ? null : raw / settings.scale);
}

function makeRows(series, secondsPerSample) {
  const rowCount = Math.max(...channels.map((channel) => series[channel.key].length), 0);
  const rows = [];
  for (let i = 0; i < rowCount; i += 1) {
    rows.push({
      index: i,
      seconds: i * secondsPerSample,
      temperature: valueAt(series.temperature, i),
      current: valueAt(series.current, i),
      pressure: valueAt(series.pressure, i),
    });
  }
  return rows;
}

function valueAt(list, index) {
  return index < list.length ? list[index] : null;
}

function renderAll() {
  els.emptyState.style.display = state.rows.length ? "none" : "grid";
  els.downloadCsv.disabled = !state.rows.length;
  renderStats();
  renderTable();
  resizeCanvas();
  drawChart();
}

function renderStats() {
  channels.forEach((channel) => {
    const values = state.series[channel.key].filter((value) => value !== null);
    const stat = document.querySelector(`#${channel.key === "temperature" ? "temp" : channel.key}Stat`);
    if (!values.length) {
      stat.textContent = "-";
      return;
    }
    const min = Math.min(...values);
    const max = Math.max(...values);
    const avg = values.reduce((sum, value) => sum + value, 0) / values.length;
    stat.textContent = `${formatNumber(avg)}${channel.unit} avg / ${formatNumber(min)}-${formatNumber(max)}`;
  });

  if (!state.rows.length) {
    els.durationStat.textContent = "-";
    return;
  }
  const seconds = state.rows[state.rows.length - 1].seconds;
  els.durationStat.textContent = formatDuration(seconds);
}

function renderTable() {
  const rows = state.rows.slice(0, 500);
  els.dataRows.innerHTML = rows.map((row) => `
    <tr>
      <td>${formatDuration(row.seconds)}</td>
      <td>${formatCell(row.temperature, "°C")}</td>
      <td>${formatCell(row.current, "")}</td>
      <td>${formatCell(row.pressure, "")}</td>
    </tr>
  `).join("");
}

function resizeCanvas() {
  const rect = els.chart.getBoundingClientRect();
  const ratio = window.devicePixelRatio || 1;
  const width = Math.max(320, Math.floor(rect.width * ratio));
  const height = Math.max(260, Math.floor(rect.height * ratio));
  if (els.chart.width !== width || els.chart.height !== height) {
    els.chart.width = width;
    els.chart.height = height;
  }
}

function drawChart() {
  const width = els.chart.width;
  const height = els.chart.height;
  ctx.clearRect(0, 0, width, height);
  drawBackground(width, height);
  if (!state.rows.length) return;

  const pad = {
    left: 58,
    right: 22,
    top: 24,
    bottom: 42,
  };
  const plot = {
    x: pad.left,
    y: pad.top,
    w: width - pad.left - pad.right,
    h: height - pad.top - pad.bottom,
  };

  const visibleChannels = getVisibleChannels();
  const visibleRows = state.rows.slice(Math.floor(state.view.start), Math.ceil(state.view.end) + 1);
  const allValues = [];
  visibleChannels.forEach((channel) => {
    visibleRows.forEach((row) => {
      const value = row[channel.key];
      if (value !== null) allValues.push(value);
    });
  });

  if (!allValues.length) {
    drawAxes(plot, 0, 1);
    return;
  }

  let min = Math.min(...allValues);
  let max = Math.max(...allValues);
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const span = max - min;
  min -= span * 0.08;
  max += span * 0.08;

  drawAxes(plot, min, max);
  visibleChannels.forEach((channel) => drawSeries(channel, plot, min, max));
  drawLegend(visibleChannels, plot);
}

function drawBackground(width, height) {
  ctx.fillStyle = "#fbfcfe";
  ctx.fillRect(0, 0, width, height);
}

function drawAxes(plot, min, max) {
  ctx.strokeStyle = "#d9dee6";
  ctx.lineWidth = 1;
  ctx.fillStyle = "#687383";
  ctx.font = `${12 * (window.devicePixelRatio || 1)}px Segoe UI, Arial`;
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";

  for (let i = 0; i <= 5; i += 1) {
    const y = plot.y + (plot.h * i) / 5;
    const value = max - ((max - min) * i) / 5;
    ctx.beginPath();
    ctx.moveTo(plot.x, y);
    ctx.lineTo(plot.x + plot.w, y);
    ctx.stroke();
    ctx.fillText(formatNumber(value), plot.x - 8, y);
  }

  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  for (let i = 0; i <= 6; i += 1) {
    const x = plot.x + (plot.w * i) / 6;
    const rowIndex = state.view.start + ((state.view.end - state.view.start) * i) / 6;
    const seconds = rowIndex * getSettings().secondsPerSample;
    ctx.fillText(formatDuration(seconds), x, plot.y + plot.h + 12);
  }

  ctx.strokeStyle = "#9aa5b3";
  ctx.beginPath();
  ctx.moveTo(plot.x, plot.y);
  ctx.lineTo(plot.x, plot.y + plot.h);
  ctx.lineTo(plot.x + plot.w, plot.y + plot.h);
  ctx.stroke();
}

function drawSeries(channel, plot, min, max) {
  const rows = state.rows;
  const start = Math.floor(state.view.start);
  const end = Math.ceil(state.view.end);
  const denom = Math.max(1, state.view.end - state.view.start);
  let drawing = false;

  ctx.strokeStyle = channel.color;
  ctx.lineWidth = 2.2 * (window.devicePixelRatio || 1);
  ctx.beginPath();

  for (let i = start; i <= end && i < rows.length; i += 1) {
    const value = rows[i][channel.key];
    if (value === null) {
      drawing = false;
      continue;
    }
    const x = plot.x + ((i - state.view.start) / denom) * plot.w;
    const y = plot.y + (1 - (value - min) / (max - min)) * plot.h;
    if (!drawing) {
      ctx.moveTo(x, y);
      drawing = true;
    } else {
      ctx.lineTo(x, y);
    }
  }
  ctx.stroke();
}

function drawLegend(visibleChannels, plot) {
  let x = plot.x + 8;
  const y = plot.y + 10;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.font = `${13 * (window.devicePixelRatio || 1)}px Segoe UI, Arial`;
  visibleChannels.forEach((channel) => {
    ctx.fillStyle = channel.color;
    ctx.fillRect(x, y - 5, 10, 10);
    ctx.fillStyle = "#445063";
    ctx.fillText(channel.label, x + 15, y);
    x += 78 * (window.devicePixelRatio || 1);
  });
}

function getVisibleChannels() {
  const checked = [...document.querySelectorAll("[data-channel]:checked")].map((input) => input.dataset.channel);
  return channels.filter((channel) => checked.includes(channel.key));
}

function updateTooltip(event) {
  if (!state.rows.length) return;
  const rect = els.chart.getBoundingClientRect();
  const x = event.clientX - rect.left;
  const ratio = window.devicePixelRatio || 1;
  const width = els.chart.width / ratio;
  const plotLeft = 58 / ratio;
  const plotRight = width - 22 / ratio;
  if (x < plotLeft || x > plotRight) {
    els.tooltip.hidden = true;
    return;
  }
  const pct = (x - plotLeft) / Math.max(1, plotRight - plotLeft);
  const index = Math.round(state.view.start + (state.view.end - state.view.start) * pct);
  const row = state.rows[Math.max(0, Math.min(state.rows.length - 1, index))];
  els.tooltip.innerHTML = `
    <strong>${formatDuration(row.seconds)}</strong><br>
    온도 ${formatCell(row.temperature, "°C")}<br>
    전류 ${formatCell(row.current, "")}<br>
    압력 ${formatCell(row.pressure, "")}
  `;
  els.tooltip.hidden = false;
  const tooltipWidth = els.tooltip.offsetWidth || 150;
  els.tooltip.style.left = `${Math.min(rect.width - tooltipWidth - 8, x + 12)}px`;
  els.tooltip.style.top = `${Math.max(8, event.clientY - rect.top - 20)}px`;
}

function zoomAt(deltaY, offsetX) {
  if (!state.rows.length) return;
  const factor = deltaY < 0 ? 0.82 : 1.22;
  const rect = els.chart.getBoundingClientRect();
  const pct = Math.max(0, Math.min(1, offsetX / rect.width));
  const span = state.view.end - state.view.start;
  const nextSpan = Math.max(10, Math.min(state.rows.length - 1, span * factor));
  const center = state.view.start + span * pct;
  let start = center - nextSpan * pct;
  let end = start + nextSpan;
  if (start < 0) {
    end -= start;
    start = 0;
  }
  if (end > state.rows.length - 1) {
    start -= end - (state.rows.length - 1);
    end = state.rows.length - 1;
  }
  state.view = { start: Math.max(0, start), end: Math.max(1, end) };
  drawChart();
}

function panBy(deltaPx) {
  const rect = els.chart.getBoundingClientRect();
  const span = state.view.end - state.view.start;
  const deltaRows = (deltaPx / Math.max(1, rect.width)) * span;
  let start = state.view.start + deltaRows;
  let end = state.view.end + deltaRows;
  if (start < 0) {
    end -= start;
    start = 0;
  }
  if (end > state.rows.length - 1) {
    start -= end - (state.rows.length - 1);
    end = state.rows.length - 1;
  }
  state.view = { start: Math.max(0, start), end: Math.max(1, end) };
  drawChart();
}

function exportCsv() {
  const header = ["seconds", "time", "temperature", "current", "pressure"];
  const lines = [header.join(",")];
  state.rows.forEach((row) => {
    lines.push([
      row.seconds,
      formatDuration(row.seconds),
      csvValue(row.temperature),
      csvValue(row.current),
      csvValue(row.pressure),
    ].join(","));
  });
  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${state.fileName.replace(/\.[^.]+$/, "") || "trend"}_decoded.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function csvValue(value) {
  return value === null ? "" : String(value);
}

function formatCell(value, unit) {
  return value === null ? "-" : `${formatNumber(value)}${unit}`;
}

function formatNumber(value) {
  return Number(value).toLocaleString("ko-KR", { maximumFractionDigits: 2 });
}

function formatDuration(seconds) {
  const safeSeconds = Math.max(0, Math.round(seconds));
  const h = Math.floor(safeSeconds / 3600);
  const m = Math.floor((safeSeconds % 3600) / 60);
  const s = safeSeconds % 60;
  if (h) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

els.fileInput.addEventListener("change", async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  const buffer = await file.arrayBuffer();
  loadValues(readUInt16LE(buffer), file.name, file.size);
});

[els.samplesPerHour, els.scale, els.marker, els.layoutMode, els.blockSize, els.zeroAsMissing].forEach((el) => {
  el.addEventListener("change", () => {
    if (state.values.length) parseValues();
  });
});

document.querySelectorAll("[data-channel]").forEach((input) => {
  input.addEventListener("change", drawChart);
});

els.resetView.addEventListener("click", () => {
  state.view = { start: 0, end: Math.max(1, state.rows.length - 1) };
  drawChart();
});

els.downloadCsv.addEventListener("click", exportCsv);
els.showQr.addEventListener("click", () => {
  els.qrModal.hidden = false;
});
els.closeQr.addEventListener("click", () => {
  els.qrModal.hidden = true;
});
els.qrModal.addEventListener("click", (event) => {
  if (event.target === els.qrModal) els.qrModal.hidden = true;
});

els.chart.addEventListener("mousemove", (event) => {
  if (state.drag) {
    panBy(state.drag.x - event.clientX);
    state.drag.x = event.clientX;
  }
  updateTooltip(event);
});

els.chart.addEventListener("mouseleave", () => {
  els.tooltip.hidden = true;
  state.drag = null;
});

els.chart.addEventListener("mousedown", (event) => {
  state.drag = { x: event.clientX };
});

window.addEventListener("mouseup", () => {
  state.drag = null;
});

els.chart.addEventListener("wheel", (event) => {
  event.preventDefault();
  zoomAt(event.deltaY, event.offsetX);
}, { passive: false });

window.addEventListener("resize", renderAll);

window.trendViewer = {
  loadValues,
  getRows: () => state.rows.map((row) => ({ ...row })),
};

renderAll();
