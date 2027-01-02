
import { registerOverlay } from 'klinecharts';

export const registerCustomOverlays = () => {
  // Arrow Overlay
  registerOverlay({
    name: 'arrow',
    totalStep: 3,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates, overlay }) => {
      if (coordinates.length > 0) {
        const x1 = coordinates[0].x;
        const y1 = coordinates[0].y;
        const x2 = coordinates[1]?.x ?? x1;
        const y2 = coordinates[1]?.y ?? y1;
        const lineColor = (overlay as any).styles?.line?.color || '#ef4444';
        const lineSize = (overlay as any).styles?.line?.size || 2;
        const lineStyle = (overlay as any).styles?.line?.style || 'solid';
        const styleObj = { color: lineColor, size: lineSize, style: lineStyle };
        
        const figures: any[] = [
          {
            type: 'line',
            attrs: {
              coordinates: [
                { x: x1, y: y1 },
                { x: x2, y: y2 }
              ]
            },
            style: styleObj
          }
        ];

        if (coordinates.length === 2) {
          const angle = Math.atan2(y2 - y1, x2 - x1);
          const headLength = Math.max(10, lineSize * 4);
          
          figures.push(
            {
              type: 'line',
              attrs: {
                coordinates: [
                  { x: x2, y: y2 },
                  {
                    x: x2 - headLength * Math.cos(angle - Math.PI / 6),
                    y: y2 - headLength * Math.sin(angle - Math.PI / 6)
                  }
                ]
              },
              style: styleObj
            },
            {
              type: 'line',
              attrs: {
                coordinates: [
                  { x: x2, y: y2 },
                  {
                    x: x2 - headLength * Math.cos(angle + Math.PI / 6),
                    y: y2 - headLength * Math.sin(angle + Math.PI / 6)
                  }
                ]
              },
              style: styleObj
            }
          );
        }
        return figures;
      }
      return [];
    }
  });

  // Rectangle Overlay
  registerOverlay({
    name: 'rectangle',
    totalStep: 3,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates, overlay }) => {
      if (coordinates.length > 0) {
        const x1 = coordinates[0].x;
        const y1 = coordinates[0].y;
        const x2 = coordinates[1]?.x ?? x1;
        const y2 = coordinates[1]?.y ?? y1;
        const lineColor = (overlay as any).styles?.line?.color || '#ef4444';
        const lineSize = (overlay as any).styles?.line?.size || 1.5;
        const fillColor = (overlay as any).styles?.polygon?.color || 'rgba(239, 68, 68, 0.15)';
        
        return [
          {
            type: 'polygon',
            attrs: {
              coordinates: [
                { x: x1, y: y1 },
                { x: x2, y: y1 },
                { x: x2, y: y2 },
                { x: x1, y: y2 }
              ]
            },
            style: {
              style: 'stroke_fill',
              color: fillColor,
              borderColor: lineColor,
              borderSize: lineSize
            }
          }
        ];
      }
      return [];
    }
  });
  // Barrier Overlay
  registerOverlay({
    name: 'barrier',
    totalStep: 2,
    needDefaultPointFigure: false,
    needDefaultXAxisFigure: false,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates, bounding, precision, overlay }) => {
      if (coordinates.length === 0 || !overlay.points[0]) return [];
      const { y } = coordinates[0];
      const maxWidth = Math.max(80, bounding?.width || 300);
      const maxHeight = Math.max(60, bounding?.height || 200);
      const clampedY = Math.max(12, Math.min(maxHeight - 12, y));
      const labelY = clampedY < 26 ? clampedY + 15 : clampedY - 8;
      const price = overlay.points[0].value ?? 0;
      const decimals = precision?.price ?? 2;
      const extendData = (overlay as any).extendData || {};
      const isEditable = Boolean(extendData.editable);
      const isDragging = Boolean(extendData.dragging);
      const offsetLabel = typeof extendData.offsetLabel === 'string' && extendData.offsetLabel
        ? ` (${extendData.offsetLabel})`
        : '';

      const figures: any[] = [
        {
          type: 'line',
          attrs: {
            coordinates: [
              { x: 0, y },
              { x: maxWidth, y }
            ]
          },
          style: {
            color: isDragging ? '#fbbf24' : '#f59e0b',
            size: isDragging ? 2.5 : 2,
            style: 'dashed',
            dashedValue: [4, 4]
          }
        },
        {
          type: 'text',
          attrs: {
            x: 10,
            y: labelY,
            text: `BARRIER: ${price.toFixed(decimals)}${offsetLabel}`
          },
          style: {
            color: isDragging ? '#fde68a' : '#f59e0b',
            size: 10,
            weight: 'bold',
            family: 'monospace'
          }
        }
      ];

      if (isEditable) {
        const handleW = 86;
        const handleH = 18;
        const handleX = Math.max(160, maxWidth - handleW - 10);
        const handleY = Math.max(4, Math.min(maxHeight - handleH - 4, y - handleH / 2));
        figures.push(
          {
            type: 'rect',
            attrs: {
              x: handleX,
              y: handleY,
              width: handleW,
              height: handleH,
              r: 6
            },
            style: {
              style: 'stroke_fill',
              color: isDragging ? 'rgba(245, 158, 11, 0.95)' : 'rgba(17, 23, 34, 0.9)',
              borderColor: '#f59e0b',
              borderSize: 1
            }
          },
          {
            type: 'text',
            attrs: {
              x: handleX + handleW / 2,
              y: handleY + handleH / 2,
              text: isDragging ? 'MOVING...' : '↕ DRAG LINE',
              align: 'center',
              baseline: 'middle'
            },
            style: {
              color: isDragging ? '#090d14' : '#fbbf24',
              size: 9,
              weight: 'bold',
              family: 'monospace'
            }
          }
        );
      }

      return figures;
    }
  });

  // Trade Line Overlay (Horizontal Entry/Barrier Span with Start & End Time Badges)
  registerOverlay({
    name: 'tradeLine',
    totalStep: 2,
    needDefaultPointFigure: false,
    needDefaultXAxisFigure: false,
    needDefaultYAxisFigure: false,
    createPointFigures: ({ coordinates, bounding, precision, overlay }) => {
      if (coordinates.length === 0 || !overlay.points[0]) return [];
      const maxWidth = Math.max(80, bounding?.width || 300);
      const maxHeight = Math.max(60, bounding?.height || 200);
      const ext = (overlay as any).extendData || {};

      const rawX1 = coordinates[0]?.x;
      const rawX2 = coordinates[1]?.x;
      const yRaw = coordinates[0]?.y;
      if (!Number.isFinite(rawX1) || !Number.isFinite(yRaw)) return [];

      const y = Math.max(22, Math.min(maxHeight - 28, yRaw));
      const price = Number(overlay.points[0].value ?? ext.entryPrice ?? 0);
      const profit = Number(ext.profit ?? (overlay.points[0] as any).profit ?? 0);
      const type = String(ext.contractType ?? (overlay.points[0] as any).type ?? 'TRADE').toUpperCase();
      const duration = Number(ext.durationSec ?? (overlay.points[0] as any).duration ?? 30);
      const remainingSec = typeof ext.remainingSec === 'number' ? Math.max(0, Math.ceil(ext.remainingSec)) : null;
      const startTimeSec = Number(ext.startTimeSec || 0);
      const expiryTimeSec = Number(ext.expiryTimeSec || 0);
      const tradeIndex = Number(ext.tradeIndex || 0);
      const decimals = precision?.price ?? 2;

      const formatHms = (sec: number) => {
        if (!Number.isFinite(sec) || sec <= 0) return '--:--:--';
        const d = new Date(sec * 1000);
        const hh = String(d.getHours()).padStart(2, '0');
        const mm = String(d.getMinutes()).padStart(2, '0');
        const ss = String(d.getSeconds()).padStart(2, '0');
        return `${hh}:${mm}:${ss}`;
      };

      const formatDurationAdaptive = (totalSec: number): string => {
        const safe = Math.max(0, Math.round(totalSec));
        if (safe < 60) {
          return `${safe}s`;
        }
        if (safe < 3600) {
          const mins = Math.floor(safe / 60);
          const secs = safe % 60;
          return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
        }
        if (safe < 86400) {
          const hours = Math.floor(safe / 3600);
          const mins = Math.floor((safe % 3600) / 60);
          return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
        }
        const days = Math.floor(safe / 86400);
        const hours = Math.floor((safe % 86400) / 3600);
        return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
      };

      const timeDisplaySec = remainingSec !== null ? remainingSec : duration;
      const durationBadgeText = formatDurationAdaptive(timeDisplaySec);
      const isMultiplier = Boolean(ext.isMultiplier);
      const multiplierVal = ext.multiplierVal ? Number(ext.multiplierVal) : null;
      const startTimeLabel = `START ${formatHms(startTimeSec)}`;
      const endTimeLabel = isMultiplier
        ? `OPEN${multiplierVal ? ` · x${multiplierVal}` : ''} · ${durationBadgeText}`
        : `END ${formatHms(expiryTimeSec)} · ${durationBadgeText}`;

      const x1 = Math.max(6, Math.min(maxWidth - 26, rawX1));
      let x2: number;
      let isEndOffscreenRight = false;

      if (typeof rawX2 === 'number' && Number.isFinite(rawX2) && rawX2 > rawX1 + 2) {
        if (rawX2 > maxWidth - 6) {
          x2 = maxWidth - 6;
          isEndOffscreenRight = true;
        } else {
          x2 = Math.max(x1 + 14, rawX2);
        }
      } else {
        const estimatedOffset = Math.max(48, Math.min(maxWidth - x1 - 6, duration * 3));
        x2 = Math.min(maxWidth - 6, x1 + estimatedOffset);
      }

      const isBarrierTrade = Boolean(ext.isBarrierTrade);
      const isWin = profit >= 0;
      const lineColor = isMultiplier
        ? 'rgba(226, 232, 240, 0.58)'
        : isBarrierTrade
          ? '#3b82f6'
          : (isWin ? '#22c55e' : '#ef4444');
      const glowColor = isMultiplier
        ? 'rgba(148, 163, 184, 0.16)'
        : isBarrierTrade
          ? 'rgba(59, 130, 246, 0.22)'
          : (isWin ? 'rgba(34, 197, 94, 0.22)' : 'rgba(239, 68, 68, 0.22)');
      const textColor = isMultiplier
        ? (isWin ? '#86efac' : '#fca5a5')
        : isBarrierTrade ? '#60a5fa' : (isWin ? '#4ade80' : '#f87171');
      const dotColor = isMultiplier
        ? 'rgba(226, 232, 240, 0.85)'
        : isBarrierTrade ? '#3b82f6' : (isWin ? '#22c55e' : '#ef4444');

      const currCode = String(ext.currency || 'USD').toUpperCase();
      const currPrefix = currCode === 'USD' ? '$' : currCode === 'EUR' ? '€' : currCode === 'GBP' ? '£' : `${currCode} `;
      const profitStr = Number.isFinite(profit)
        ? ` (${profit >= 0 ? '+' : '-'}${currPrefix}${Math.abs(profit).toFixed(2)})`
        : '';
      const entryText = isMultiplier
        ? `BOUGHT ${type}${multiplierVal ? ` x${multiplierVal}` : ''} @ ${price.toFixed(decimals)}${profitStr}`
        : isBarrierTrade
          ? `${type} BARRIER @ ${price.toFixed(decimals)}${profitStr}`
          : `${type} @ ${price.toFixed(decimals)}${profitStr}`;

      const badgeH = 18;
      const startBadgeW = Math.max(88, Math.round(startTimeLabel.length * 5.7 + 14));
      const endDisplayLabel = isEndOffscreenRight ? `${endTimeLabel} →` : endTimeLabel;
      const endBadgeW = Math.max(106, Math.round(endDisplayLabel.length * 5.7 + 14));

      // Place top price/PnL label cleanly above the horizontal line (or below if near top)
      const labelAbove = y > 36;
      const topLabelY = labelAbove ? y - 10 : y + 18;
      const clampedLabelX = Math.max(8, Math.min(maxWidth - Math.min(maxWidth - 16, Math.max(140, entryText.length * 6.2)), x1 + 6));

      // Place START and END time pills directly along the opposite side of the horizontal line
      const preferredBadgeY = labelAbove ? y + 8 + (tradeIndex % 2) * 22 : y - badgeH - 8 - (tradeIndex % 2) * 22;
      const clampedBadgeY = Math.max(6, Math.min(maxHeight - badgeH - 6, preferredBadgeY));

      const startBadgeX = Math.max(6, Math.min(maxWidth - startBadgeW - 6, x1));
      let endBadgeX = Math.max(
        6,
        Math.min(
          maxWidth - endBadgeW - 6,
          isEndOffscreenRight || x2 - endBadgeW * 0.5 + endBadgeW > maxWidth - 6
            ? x2 - endBadgeW
            : x2 - endBadgeW * 0.5
        )
      );
      let endBadgeY = clampedBadgeY;

      // Avoid Start/End pill collision when span x1..x2 is short
      const overlapsHorizontally =
        endBadgeX < startBadgeX + startBadgeW + 6 && endBadgeX + endBadgeW > startBadgeX - 6;
      if (overlapsHorizontally) {
        if (startBadgeX + startBadgeW + 6 + endBadgeW <= maxWidth - 6) {
          endBadgeX = startBadgeX + startBadgeW + 6;
        } else {
          const stackedBelow = clampedBadgeY + badgeH + 4 <= maxHeight - badgeH - 4;
          endBadgeY = stackedBelow ? clampedBadgeY + badgeH + 4 : Math.max(6, clampedBadgeY - badgeH - 4);
        }
      }

      const figures: any[] = [
        // Subtle horizontal glow halo for readability over candles
        {
          type: 'line',
          attrs: {
            coordinates: [
              { x: x1, y },
              { x: x2, y }
            ]
          },
          style: {
            color: glowColor,
            size: 6,
            style: 'solid'
          },
          ignoreEvent: true
        },
        // Primary horizontal trade span line from start to end
        {
          type: 'line',
          attrs: {
            coordinates: [
              { x: x1, y },
              { x: x2, y }
            ]
          },
          style: {
            color: lineColor,
            size: isBarrierTrade ? 2.5 : isMultiplier ? 1.75 : 2,
            style: isMultiplier ? 'dashed' : 'solid',
            ...(isMultiplier ? { dashedValue: [6, 3] } : {})
          },
          ignoreEvent: true
        },
        // Small vertical end-cap ticks right on the horizontal line (not full-height)
        {
          type: 'line',
          attrs: {
            coordinates: [
              { x: x1, y: y - 5 },
              { x: x1, y: y + 5 }
            ]
          },
          style: {
            color: lineColor,
            size: 1.5,
            style: 'solid'
          },
          ignoreEvent: true
        },
        {
          type: 'line',
          attrs: {
            coordinates: [
              { x: x2, y: y - 5 },
              { x: x2, y: y + 5 }
            ]
          },
          style: {
            color: lineColor,
            size: 1.5,
            style: 'solid'
          },
          ignoreEvent: true
        },
        // Execution entry dot marker
        {
          type: 'circle',
          attrs: {
            x: x1,
            y,
            r: 4
          },
          style: {
            style: 'fill',
            color: dotColor
          },
          ignoreEvent: true
        },
        // Target expiry ring marker
        {
          type: 'circle',
          attrs: {
            x: x2,
            y,
            r: 4
          },
          style: {
            style: 'stroke',
            color: dotColor,
            size: 2
          },
          ignoreEvent: true
        },
        // Floating label with entry/barrier price & live P&L above the horizontal line
        {
          type: 'text',
          attrs: {
            x: clampedLabelX,
            y: topLabelY,
            text: entryText
          },
          style: {
            color: textColor,
            size: 10,
            weight: 'bold',
            family: 'monospace'
          },
          ignoreEvent: true
        },
        // Start time pill badge anchored to the horizontal line start
        {
          type: 'rect',
          attrs: {
            x: startBadgeX,
            y: clampedBadgeY,
            width: startBadgeW,
            height: badgeH,
            r: 5
          },
          style: {
            style: 'stroke_fill',
            color: isMultiplier ? 'rgba(10, 14, 22, 0.72)' : 'rgba(10, 14, 22, 0.84)',
            borderColor: 'rgba(56, 189, 248, 0.55)',
            borderSize: 1
          },
          ignoreEvent: true
        },
        {
          type: 'text',
          attrs: {
            x: startBadgeX + startBadgeW / 2,
            y: clampedBadgeY + badgeH / 2,
            text: startTimeLabel,
            align: 'center',
            baseline: 'middle'
          },
          style: {
            color: '#7dd3fc',
            size: 9,
            weight: 'bold',
            family: 'monospace'
          },
          ignoreEvent: true
        },
        // End time + adaptive duration/countdown pill badge anchored to the horizontal line end
        {
          type: 'rect',
          attrs: {
            x: endBadgeX,
            y: endBadgeY,
            width: endBadgeW,
            height: badgeH,
            r: 5
          },
          style: {
            style: 'stroke_fill',
            color: isMultiplier ? 'rgba(10, 14, 22, 0.72)' : 'rgba(10, 14, 22, 0.84)',
            borderColor: isWin ? 'rgba(34, 197, 94, 0.58)' : 'rgba(245, 158, 11, 0.58)',
            borderSize: 1
          },
          ignoreEvent: true
        },
        {
          type: 'text',
          attrs: {
            x: endBadgeX + endBadgeW / 2,
            y: endBadgeY + badgeH / 2,
            text: endDisplayLabel,
            align: 'center',
            baseline: 'middle'
          },
          style: {
            color: isWin ? '#86efac' : '#fcd34d',
            size: 9,
            weight: 'bold',
            family: 'monospace'
          },
          ignoreEvent: true
        }
      ];

      return figures;
    }
  });

  // Multiplier Take Profit / Stop Loss Transparent Horizontal Limit Line Overlay
  registerOverlay({
    name: 'tradeLimitLine',
    totalStep: 2,
    needDefaultPointFigure: false,
    needDefaultXAxisFigure: false,
    needDefaultYAxisFigure: false,
    createPointFigures: ({ coordinates, bounding, precision, overlay }) => {
      if (coordinates.length === 0 || !overlay.points[0]) return [];
      const maxWidth = Math.max(120, bounding?.width || 300);
      const maxHeight = Math.max(80, bounding?.height || 200);
      const ext = (overlay as any).extendData || {};

      const rawX1 = coordinates[0]?.x;
      const rawY = coordinates[0]?.y;
      if (!Number.isFinite(rawX1) || !Number.isFinite(rawY)) return [];

      const role = ext.role === 'sl' ? 'sl' : 'tp';
      const isTp = role === 'tp';
      const decimals = precision?.price ?? 2;
      const price = Number(overlay.points[0].value ?? ext.price ?? 0);
      const rawAmount = ext.amount !== undefined && ext.amount !== null ? Math.abs(Number(ext.amount)) : NaN;
      const currCode = String(ext.currency || 'USD').toUpperCase();
      const currPrefix = currCode === 'USD' ? '$' : currCode === 'EUR' ? '€' : currCode === 'GBP' ? '£' : `${currCode} `;
      const amountStr = Number.isFinite(rawAmount) && rawAmount > 0
        ? ` (${isTp ? '+' : '-'}${currPrefix}${rawAmount.toFixed(2)})`
        : '';

      const prefix = isTp ? 'TP' : 'SL';
      const isAbove = rawY < 10;
      const isBelow = rawY > maxHeight - 10;
      const offscreenArrow = isAbove ? '↑ ' : isBelow ? '↓ ' : '';
      const labelText = `${offscreenArrow}${prefix} @ ${price.toFixed(decimals)}${amountStr}`;

      const lineColor = isTp ? 'rgba(34, 197, 94, 0.58)' : 'rgba(239, 68, 68, 0.58)';
      const haloColor = isTp ? 'rgba(34, 197, 94, 0.14)' : 'rgba(239, 68, 68, 0.14)';
      const pillBg = isTp ? 'rgba(20, 83, 45, 0.48)' : 'rgba(127, 29, 29, 0.48)';
      const pillBorder = isTp ? 'rgba(74, 222, 128, 0.68)' : 'rgba(248, 113, 113, 0.68)';
      const textColor = isTp ? '#86efac' : '#fca5a5';

      const x1 = Math.max(6, Math.min(maxWidth - 48, rawX1));
      const x2 = maxWidth - 6;

      const badgeH = 18;
      const badgeW = Math.max(108, Math.round(labelText.length * 5.8 + 16));
      const badgeX = Math.max(6, x2 - badgeW - 6);
      const clampedLineY = Math.max(10, Math.min(maxHeight - 10, rawY));
      const badgeY = Math.max(6, Math.min(maxHeight - badgeH - 6, clampedLineY - badgeH / 2));

      const figures: any[] = [];

      if (!isAbove && !isBelow) {
        figures.push(
          {
            type: 'line',
            attrs: {
              coordinates: [
                { x: x1, y: rawY },
                { x: x2, y: rawY }
              ]
            },
            style: {
              color: haloColor,
              size: 6,
              style: 'solid'
            },
            ignoreEvent: true
          },
          {
            type: 'line',
            attrs: {
              coordinates: [
                { x: x1, y: rawY },
                { x: x2, y: rawY }
              ]
            },
            style: {
              color: lineColor,
              size: 1.75,
              style: 'dashed',
              dashedValue: [6, 4]
            },
            ignoreEvent: true
          },
          {
            type: 'circle',
            attrs: {
              x: x1,
              y: rawY,
              r: 3.5
            },
            style: {
              style: 'fill',
              color: lineColor
            },
            ignoreEvent: true
          }
        );
      }

      figures.push(
        {
          type: 'rect',
          attrs: {
            x: badgeX,
            y: badgeY,
            width: badgeW,
            height: badgeH,
            r: 5
          },
          style: {
            style: 'stroke_fill',
            color: pillBg,
            borderColor: pillBorder,
            borderSize: 1
          },
          ignoreEvent: true
        },
        {
          type: 'text',
          attrs: {
            x: badgeX + badgeW / 2,
            y: badgeY + badgeH / 2,
            text: labelText,
            align: 'center',
            baseline: 'middle'
          },
          style: {
            color: textColor,
            size: 9,
            weight: 'bold',
            family: 'monospace'
          },
          ignoreEvent: true
        }
      );

      return figures;
    }
  });

  // Circle Overlay
  registerOverlay({
    name: 'circle',
    totalStep: 3,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates, overlay }) => {
      if (coordinates.length > 0) {
        const p1 = coordinates[0];
        const p2 = coordinates[1] ?? p1;
        const radius = Math.max(0, Math.sqrt(Math.pow(p2.x - p1.x, 2) + Math.pow(p2.y - p1.y, 2)));
        const lineColor = (overlay as any).styles?.line?.color || '#ef4444';
        const lineSize = (overlay as any).styles?.line?.size || 1.5;
        const fillColor = (overlay as any).styles?.polygon?.color || 'rgba(239, 68, 68, 0.12)';
        return [
          {
            type: 'circle',
            attrs: {
              x: p1.x,
              y: p1.y,
              r: radius
            },
            style: {
              style: 'stroke_fill',
              color: fillColor,
              borderColor: lineColor,
              borderSize: lineSize
            }
          }
        ];
      }
      return [];
    }
  });

  // Triangle Overlay
  registerOverlay({
    name: 'triangle',
    totalStep: 4,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates, overlay }) => {
      if (coordinates.length > 0) {
        const p1 = coordinates[0];
        const p2 = coordinates[1] ?? p1;
        const p3 = coordinates[2] ?? p2;
        const lineColor = (overlay as any).styles?.line?.color || '#ef4444';
        const lineSize = (overlay as any).styles?.line?.size || 1.5;
        const fillColor = (overlay as any).styles?.polygon?.color || 'rgba(239, 68, 68, 0.12)';
        return [
          {
            type: 'polygon',
            attrs: {
              coordinates: [p1, p2, p3]
            },
            style: {
              style: 'stroke_fill',
              color: fillColor,
              borderColor: lineColor,
              borderSize: lineSize
            }
          }
        ];
      }
      return [];
    }
  });

  // Text / Annotation Overlay
  registerOverlay({
    name: 'text',
    totalStep: 2,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates, bounding, overlay }) => {
      if (coordinates.length > 0) {
        const { x, y } = coordinates[0];
        const maxWidth = Math.max(80, bounding?.width || 300);
        const maxHeight = Math.max(60, bounding?.height || 200);
        const clampedX = Math.max(8, Math.min(maxWidth - 96, x));
        const clampedY = Math.max(18, Math.min(maxHeight - 8, y));
        const text = (overlay as any).styles?.text?.content || (overlay as any).extendData || (overlay as any).label || 'Text Note';
        const textColor = (overlay as any).styles?.text?.color || (overlay as any).styles?.line?.color || '#ffffff';
        const textSize = (overlay as any).styles?.text?.size || 12;
        return [
          {
            type: 'text',
            attrs: {
              x: clampedX,
              y: clampedY,
              text: text,
              align: 'left',
              baseline: 'bottom'
            },
            style: {
              color: textColor,
              size: textSize,
              family: 'sans-serif',
              weight: 'bold'
            }
          }
        ];
      }
      return [];
    }
  });

  // Fibonacci Arc Overlay
  registerOverlay({
    name: 'arc',
    totalStep: 3,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates }) => {
      if (coordinates.length > 1) {
        const p1 = coordinates[0];
        const p2 = coordinates[1];
        const radius = Math.max(0, Math.sqrt(Math.pow(p2.x - p1.x, 2) + Math.pow(p2.y - p1.y, 2)));
        const ratios = [0.236, 0.382, 0.5, 0.618, 0.786, 1.0];
        const colors = ['#3b82f6', '#22c55e', '#eab308', '#a855f7', '#ef4444', '#38bdf8'];
        
        const figures: any[] = [];
        
        // Draw connecting line
        figures.push({
          type: 'line',
          attrs: {
            coordinates: [p1, p2]
          },
          style: {
            color: 'rgba(255, 255, 255, 0.2)',
            style: 'dashed',
            dashedValue: [2, 2]
          }
        });

        // Draw multiple circles at Fibonacci ratios
        ratios.forEach((ratio, idx) => {
          figures.push({
            type: 'circle',
            attrs: {
              x: p1.x,
              y: p1.y,
              r: Math.max(0, radius * ratio)
            },
            style: {
              style: 'stroke',
              color: colors[idx % colors.length]
            }
          });
        });
        
        return figures;
      }
      return [];
    }
  });

  // Colourful Fibonacci Retracement Overlay
  registerOverlay({
    name: 'fibonacci',
    totalStep: 3,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates, bounding }) => {
      if (coordinates.length > 1) {
        const p1 = coordinates[0];
        const p2 = coordinates[1];
        const yDiff = p2.y - p1.y;
        const maxWidth = Math.max(80, bounding?.width || 300);
        const maxHeight = Math.max(60, bounding?.height || 200);
        
        const levels = [
          { ratio: 0, label: '0.000', color: '#ef4444' },
          { ratio: 0.236, label: '0.236', color: '#f97316' },
          { ratio: 0.382, label: '0.382', color: '#eab308' },
          { ratio: 0.5, label: '0.500', color: '#22c55e' },
          { ratio: 0.618, label: '0.618', color: '#06b6d4' },
          { ratio: 0.786, label: '0.786', color: '#3b82f6' },
          { ratio: 1.0, label: '1.000', color: '#a855f7' }
        ];
        
        const figures: any[] = [];
        
        // Connecting diagonal trendline
        figures.push({
          type: 'line',
          attrs: {
            coordinates: [p1, p2]
          },
          style: {
            color: 'rgba(255, 255, 255, 0.3)',
            style: 'dashed',
            dashedValue: [2, 2]
          }
        });

        levels.forEach(level => {
          const y = p1.y + yDiff * level.ratio;
          const labelY = Math.max(12, Math.min(maxHeight - 6, y < 18 ? y + 12 : y - 4));
          figures.push(
            {
              type: 'line',
              attrs: {
                coordinates: [
                  { x: 0, y },
                  { x: maxWidth, y }
                ]
              },
              style: {
                color: level.color,
                size: 1
              }
            },
            {
              type: 'text',
              attrs: {
                x: Math.max(8, Math.min(maxWidth - 110, 10)),
                y: labelY,
                text: `${level.label} (${(level.ratio * 100).toFixed(1)}%)`
              },
              style: {
                color: level.color,
                size: 10,
                weight: 'bold',
                family: 'monospace'
              }
            }
          );
        });
        
        return figures;
      }
      return [];
    }
  });

  // Freehand Brush Overlay
  registerOverlay({
    name: 'brush',
    totalStep: 2,
    needDefaultPointFigure: false,
    needDefaultXAxisFigure: false,
    needDefaultYAxisFigure: false,
    createPointFigures: ({ coordinates, overlay }) => {
      const color = (overlay as any).styles?.line?.color || '#ef4444';
      const size = (overlay as any).styles?.line?.size || 2;
      if (coordinates.length > 1) {
        return [
          {
            type: 'line',
            attrs: {
              coordinates: coordinates
            },
            style: {
              color,
              size
            }
          }
        ];
      }
      if (coordinates.length === 1) {
        return [
          {
            type: 'circle',
            attrs: {
              x: coordinates[0].x,
              y: coordinates[0].y,
              r: Math.max(1.5, size / 2)
            },
            style: {
              style: 'fill',
              color
            }
          }
        ];
      }
      return [];
    }
  });

  // Highlighter Overlay
  registerOverlay({
    name: 'highlighter',
    totalStep: 2,
    needDefaultPointFigure: false,
    needDefaultXAxisFigure: false,
    needDefaultYAxisFigure: false,
    createPointFigures: ({ coordinates, overlay }) => {
      const color = (overlay as any).styles?.line?.color || 'rgba(239, 68, 68, 0.35)';
      const size = (overlay as any).styles?.line?.size || 10;
      if (coordinates.length > 1) {
        return [
          {
            type: 'line',
            attrs: {
              coordinates: coordinates
            },
            style: {
              color,
              size
            }
          }
        ];
      }
      if (coordinates.length === 1) {
        return [
          {
            type: 'circle',
            attrs: {
              x: coordinates[0].x,
              y: coordinates[0].y,
              r: Math.max(3, size / 2)
            },
            style: {
              style: 'fill',
              color
            }
          }
        ];
      }
      return [];
    }
  });
};
