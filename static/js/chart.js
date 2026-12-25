/** Small local line-chart renderer so habit graphs need no third-party CDN offline. */

(function installLocalChart() {
  class LocalLineChart {
    constructor(canvas, config) {
      this.canvas = canvas;
      this.config = config;
      this.resizeObserver = typeof ResizeObserver === "function"
        ? new ResizeObserver(() => this.draw())
        : null;
      if (this.resizeObserver) this.resizeObserver.observe(canvas.parentElement || canvas);
      this.resizeHandler = () => this.draw();
      window.addEventListener("resize", this.resizeHandler);
      this.draw();
    }

    destroy() {
      this.resizeObserver?.disconnect();
      window.removeEventListener("resize", this.resizeHandler);
      const context = this.canvas.getContext("2d");
      if (context) context.clearRect(0, 0, this.canvas.width, this.canvas.height);
    }

    draw() {
      const context = this.canvas.getContext("2d");
      if (!context) return;
      const rect = this.canvas.getBoundingClientRect();
      const width = Math.max(260, rect.width || this.canvas.parentElement?.clientWidth || 260);
      const height = Math.max(190, rect.height || this.canvas.parentElement?.clientHeight || 270);
      const pixelRatio = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
      this.canvas.width = Math.round(width * pixelRatio);
      this.canvas.height = Math.round(height * pixelRatio);
      context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
      context.clearRect(0, 0, width, height);

      const chartData = this.config.data || {};
      const dataset = chartData.datasets?.[0] || {};
      const labels = chartData.labels || [];
      const values = (dataset.data || []).map(Number);
      const minValue = Number(this.config.options?.scales?.y?.min ?? 1);
      const maxValue = Number(this.config.options?.scales?.y?.max ?? 5);
      const left = 38;
      const right = 12;
      const top = 28;
      const bottom = 34;
      const plotWidth = Math.max(1, width - left - right);
      const plotHeight = Math.max(1, height - top - bottom);

      context.textBaseline = "middle";
      context.font = '700 11px Consolas, "Courier New", monospace';
      context.textAlign = "left";
      context.fillStyle = "#111111";
      context.strokeStyle = "rgba(17, 17, 17, 0.18)";
      context.lineWidth = 1;
      for (let tick = minValue; tick <= maxValue; tick += 1) {
        const y = top + ((maxValue - tick) / (maxValue - minValue || 1)) * plotHeight;
        context.beginPath();
        context.moveTo(left, y);
        context.lineTo(width - right, y);
        context.stroke();
        context.fillText(String(tick), 2, y);
      }

      const label = String(dataset.label || "");
      context.fillStyle = dataset.backgroundColor || "#FFD600";
      context.strokeStyle = "#111111";
      context.lineWidth = 2;
      context.fillRect(left + 1, 7, 14, 12);
      context.strokeRect(left + 1, 7, 14, 12);
      context.fillStyle = "#111111";
      context.font = '700 12px Consolas, "Courier New", monospace';
      context.fillText(label, left + 21, 13);

      const points = values
        .map((value, index) => ({ value, index }))
        .filter((point) => Number.isFinite(point.value));
      if (points.length) {
        const position = (index) => points.length === 1
          ? left + plotWidth / 2
          : left + (index / (labels.length - 1)) * plotWidth;
        const pointY = (value) =>
          top + ((maxValue - value) / (maxValue - minValue || 1)) * plotHeight;

        context.beginPath();
        context.moveTo(position(points[0].index), top + plotHeight);
        points.forEach((point) => context.lineTo(position(point.index), pointY(point.value)));
        context.lineTo(position(points[points.length - 1].index), top + plotHeight);
        context.closePath();
        context.fillStyle = dataset.backgroundColor || "rgba(255, 214, 0, 0.28)";
        context.fill();

        context.beginPath();
        points.forEach((point, pointIndex) => {
          const x = position(point.index);
          const y = pointY(point.value);
          if (pointIndex === 0) context.moveTo(x, y);
          else context.lineTo(x, y);
        });
        context.strokeStyle = dataset.borderColor || "#111111";
        context.lineWidth = Number(dataset.borderWidth) || 3;
        context.stroke();

        points.forEach((point) => {
          const x = position(point.index);
          const y = pointY(point.value);
          const radius = Number(dataset.pointRadius) || 5;
          context.fillStyle = dataset.pointBackgroundColor || "#FFD600";
          context.strokeStyle = dataset.pointBorderColor || "#111111";
          context.lineWidth = Number(dataset.pointBorderWidth) || 2;
          context.fillRect(x - radius / 2, y - radius / 2, radius, radius);
          context.strokeRect(x - radius / 2, y - radius / 2, radius, radius);
        });
      }

      if (labels.length) {
        const maxLabels = Math.max(2, Math.floor(plotWidth / 90));
        const labelStep = Math.max(1, Math.ceil(labels.length / maxLabels));
        context.fillStyle = "#111111";
        context.font = '700 10px Consolas, "Courier New", monospace';
        context.textAlign = "center";
        labels.forEach((text, index) => {
          if (index % labelStep !== 0 && index !== labels.length - 1) return;
          const x = labels.length === 1 ? left + plotWidth / 2 : left + (index / (labels.length - 1)) * plotWidth;
          context.fillText(String(text), x, height - 9, 92);
        });
      }
    }
  }

  window.Chart = LocalLineChart;
})();
