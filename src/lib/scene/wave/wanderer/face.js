// @ts-nocheck
/** The drawn face: left half with open eyes, right half with closed ones. Covers x ±0.10 m, y −0.02..0.23 m from the head joint. */
export function drawFace(S = 1024) {
	const c = document.createElement('canvas');
	c.width = S * 2;
	c.height = S;
	const g = c.getContext('2d'),
		X = (m) => (m / 0.2 + 0.5) * S,
		Y = (m) => S - ((m + 0.02) / 0.25) * S,
		k = S / 0.2,
		ey = 0.113;
	g.lineCap = g.lineJoin = 'round';
	for (const shut of [false, true]) {
		g.save();
		g.translate(shut ? S : 0, 0);
		g.beginPath();
		g.rect(0, 0, S, S);
		g.clip();
		// Warmth under the eyes.
		for (const s of [-1, 1]) {
			const q = g.createRadialGradient(
				X(s * 0.044),
				Y(0.092),
				0,
				X(s * 0.044),
				Y(0.092),
				0.019 * k
			);
			q.addColorStop(0, 'rgba(232,160,158,0.16)');
			q.addColorStop(1, 'rgba(226,150,140,0)');
			g.fillStyle = q;
			g.fillRect(0, 0, S, S);
		}
		for (const s of [-1, 1]) {
			const x = (m) => X(s * m),
				inX = 0.0185,
				outX = 0.056,
				top = shut ? -0.0045 : 0.0052,
				low = -0.0084;
			const lid = () => {
				g.moveTo(x(inX), Y(ey - 0.003));
				g.bezierCurveTo(
					x(0.0245),
					Y(ey + top),
					x(0.044),
					Y(ey + top + 0.0025),
					x(outX),
					Y(ey + 0.0002)
				);
			};
			if (!shut) {
				g.save();
				g.beginPath();
				lid();
				g.bezierCurveTo(
					x(0.052),
					Y(ey + low * 0.95),
					x(0.029),
					Y(ey + low * 1.25),
					x(inX),
					Y(ey - 0.003)
				);
				g.closePath();
				g.fillStyle = '#d9d6de';
				g.fill();
				g.clip();
				const ix = 0.0372,
					iy = ey + 0.0006,
					rx = 0.0098 * k,
					ry = 0.0104 * k,
					q = g.createLinearGradient(0, Y(iy) - ry, 0, Y(iy) + ry);
				q.addColorStop(0, '#4b4148');
				q.addColorStop(0.5, '#a8834c');
				q.addColorStop(1, '#f7e2ae');
				const oval = (cx, cy, a, b) => {
					g.beginPath();
					g.ellipse(cx, cy, a, b, 0, 0, 7);
				};
				g.fillStyle = q;
				oval(x(ix), Y(iy), rx, ry);
				g.fill();
				g.strokeStyle = '#4a3d40';
				g.lineWidth = 0.0008 * k;
				g.stroke();
				g.fillStyle = '#352b30';
				oval(x(ix), Y(iy + 0.0005), rx * 0.34, ry * 0.36);
				g.fill();
				g.fillStyle = 'rgba(50,40,60,0.38)';
				g.fillRect(0, Y(ey + 0.011), S, 0.0085 * k); // shade of the lid
				g.fillStyle = '#fff';
				oval(X(s * ix - 0.003), Y(iy + 0.0046), 0.0021 * k, 0.0026 * k);
				g.fill();
				g.globalAlpha = 0.7;
				oval(X(s * ix + 0.0034), Y(iy - 0.0052), 0.0014 * k, 0.0012 * k);
				g.fill();
				g.restore();
				g.strokeStyle = 'rgba(96,70,70,0.75)';
				g.lineWidth = 0.0009 * k;
				g.beginPath();
				g.moveTo(x(0.053), Y(ey - 0.0042));
				g.bezierCurveTo(
					x(0.047),
					Y(ey + low * 1.05),
					x(0.035),
					Y(ey + low * 1.18),
					x(0.0265),
					Y(ey - 0.0078)
				);
				g.stroke();
				g.strokeStyle = 'rgba(110,86,86,0.7)';
				g.lineWidth = 0.0008 * k;
				g.beginPath();
				g.moveTo(x(0.025), Y(ey + 0.0072));
				g.bezierCurveTo(
					x(0.034),
					Y(ey + 0.0118),
					x(0.045),
					Y(ey + 0.0112),
					x(0.0545),
					Y(ey + 0.006)
				);
				g.stroke();
			}
			// Upper lash: thick toward the outer corner.
			g.fillStyle = '#4a424e';
			g.beginPath();
			lid();
			g.lineTo(x(0.0592), Y(ey - (shut ? 0.0032 : 0.0006)));
			g.bezierCurveTo(
				x(0.047),
				Y(ey + top + 0.0048),
				x(0.025),
				Y(ey + top + 0.0018),
				x(inX),
				Y(ey - 0.003)
			);
			g.fill();
			// Brow: pale, a little worried.
			g.fillStyle = 'rgba(176,172,186,0.85)';
			g.beginPath();
			g.moveTo(x(0.018), Y(ey + 0.0262));
			g.bezierCurveTo(x(0.03), Y(ey + 0.0298), x(0.044), Y(ey + 0.0292), x(0.0585), Y(ey + 0.0205));
			g.bezierCurveTo(x(0.044), Y(ey + 0.0268), x(0.03), Y(ey + 0.0268), x(0.018), Y(ey + 0.0236));
			g.fill();
		}
		// Nose and mouth: a few small strokes.
		const line = (col, w, pts) => {
			g.strokeStyle = col;
			g.lineWidth = w * k;
			g.beginPath();
			g.moveTo(X(pts[0]), Y(pts[1]));
			for (let i = 2; i < pts.length; i += 4)
				g.quadraticCurveTo(X(pts[i]), Y(pts[i + 1]), X(pts[i + 2]), Y(pts[i + 3]));
			g.stroke();
		};
		line('rgba(170,112,104,0.75)', 0.001, [-0.0022, 0.0778, 0.0008, 0.0762, 0.003, 0.0784]);
		line(
			'rgba(126,70,70,0.92)',
			0.0012,
			[-0.0112, 0.0452, -0.004, 0.0442, 0, 0.045, 0.0045, 0.0441, 0.0112, 0.045]
		);
		line('rgba(190,120,112,0.55)', 0.0016, [-0.0042, 0.0386, 0, 0.0384, 0.0042, 0.0386]);
		g.restore();
	}
	return c;
}
