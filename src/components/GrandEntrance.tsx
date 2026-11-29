import { useEffect, useMemo, useRef, useState } from "react";
import { sound } from "../utils/sound";

interface Props {
  preview?: boolean;
  onComplete: () => void;
}

type Phase = "morph" | "pullout" | "lights" | "invite" | "approach" | "done";

// ─────────────────────────────────────────────────────────────
// Сцена: мир 1600×900, камера (k, fx, fy) с плавными переходами
// ─────────────────────────────────────────────────────────────
const SW = 1600;
const SH = 900;
const GROUND_Y = 752;
const TREE = { cx: 800, base: 736, top: 116 };
// домик, в который въедем в конце (координаты центра)
const SPECIAL = { x: 355, w: 158, h: 108, roof: 56 };
const SPECIAL_DOOR = { x: 355, y: GROUND_Y - SPECIAL.h * 0.32 };
const HOUSES = [
  { x: 96, w: 126, h: 90, roof: 46, tint: 0 },
  { x: 226, w: 102, h: 72, roof: 38, tint: 1 },
  { x: 492, w: 138, h: 98, roof: 52, tint: 2 },
  { x: 1104, w: 146, h: 100, roof: 52, tint: 1 },
  { x: 1278, w: 114, h: 78, roof: 42, tint: 0 },
  { x: 1442, w: 100, h: 66, roof: 36, tint: 2 },
];
const LANTERNS = [640, 800, 960];
const SCALLOPS_TILE = ["ДНИ", "ЧАСЫ", "МИНУТЫ", "СЕКУНДЫ"];

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const smooth = (t: number) => t * t * (3 - 2 * t);
const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
function mulberry32(seed: number) {
  return function () {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ── спрайты ─────────────────────────────────────────────────
function makeSprite(size: number, paint: (g: CanvasRenderingContext2D, s: number) => void): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  paint(c.getContext("2d")!, size);
  return c;
}
function makeBallSprite(hi: string, mid: string, dark: string): HTMLCanvasElement {
  return makeSprite(64, (g, s) => {
    const grad = g.createRadialGradient(s * 0.37, s * 0.34, s * 0.06, s * 0.5, s * 0.52, s * 0.55);
    grad.addColorStop(0, hi);
    grad.addColorStop(0.38, mid);
    grad.addColorStop(1, dark);
    g.fillStyle = grad;
    g.beginPath();
    g.arc(s / 2, s / 2, s * 0.46, 0, Math.PI * 2);
    g.fill();
    // блик
    g.fillStyle = "rgba(255,255,255,.85)";
    g.beginPath();
    g.ellipse(s * 0.36, s * 0.3, s * 0.1, s * 0.06, -0.6, 0, Math.PI * 2);
    g.fill();
  });
}
function makeGlowSprite(): HTMLCanvasElement {
  return makeSprite(128, (g, s) => {
    const grad = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    grad.addColorStop(0, "rgba(255,255,255,1)");
    grad.addColorStop(0.35, "rgba(255,255,255,.45)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, s, s);
  });
}
function makeBeadSprite(): HTMLCanvasElement {
  return makeSprite(32, (g, s) => {
    const grad = g.createRadialGradient(s * 0.42, s * 0.4, 0, s * 0.5, s * 0.5, s * 0.5);
    grad.addColorStop(0, "#fff6d8");
    grad.addColorStop(0.4, "#ffd77a");
    grad.addColorStop(1, "#b07818");
    g.fillStyle = grad;
    g.beginPath();
    g.arc(s / 2, s / 2, s * 0.5, 0, Math.PI * 2);
    g.fill();
  });
}
const BALL_COLORS: [string, string, string][] = [
  ["#eaf7ff", "#9fd0ff", "#1d5f9e"],
  ["#ffffff", "#cfe9ff", "#274b77"],
  ["#d9ecff", "#6fb7ff", "#123d6e"],
  ["#eaf2ff", "#b7d4f5", "#33475e"],
  ["#cfeeff", "#57a8e8", "#0e3a5f"],
  ["#ffffff", "#8fbef0", "#1b3a5e"],
  ["#f2faff", "#d5e9ff", "#3a4a66"],
];

interface Star {
  x: number;
  y: number;
  r: number;
  ph: number;
}
interface Flake {
  x: number;
  y: number;
  r: number;
  vy: number;
  drift: number;
  ph: number;
}
interface Ornament {
  x: number;
  y: number;
  r: number;
  sprite: number;
  ph: number;
  onT: number; // когда зажигается (0..1 в lights-фазе)
}
interface Bead {
  t: number;
  x: number;
  y: number;
  scale: number;
  z: number; // cos(theta): <0 — задняя сторона
  ph: number;
}
interface Sparkle {
  x: number;
  y: number;
  ph: number;
  s: number;
}
interface Smoke {
  x: number;
  y: number;
  vy: number;
  age: number;
  drift: number;
}

interface WorldState {
  flakes: Flake[];
  stars: Star[];
  ornaments: Ornament[];
  beads: Bead[];
  sparkles: Sparkle[];
}

function buildWorld(): WorldState {
  const rnd = mulberry32(20261201);
  // звёзды
  const stars: Star[] = Array.from({ length: 80 }, () => ({
    x: rnd() * SW,
    y: rnd() * 300,
    r: 0.5 + rnd() * 1.5,
    ph: rnd() * Math.PI * 2,
  }));
  // снег
  const flakes: Flake[] = Array.from({ length: 130 }, () => ({
    x: rnd() * SW,
    y: rnd() * SH,
    r: 1 + rnd() * 2.6,
    vy: 18 + rnd() * 30,
    drift: 6 + rnd() * 16,
    ph: rnd() * Math.PI * 2,
  }));
  // ярусы ели — для размещения игрушек
  const tiers = [
    { top: 330, base: 560, hw: 225 },
    { top: 232, base: 430, hw: 172 },
    { top: 140, base: 315, hw: 124 },
    { top: 48, base: 220, hw: 76 },
  ];
  const ornaments: Ornament[] = [];
  tiers.forEach((tier, ti) => {
    const count = [26, 22, 16, 10][ti];
    for (let i = 0; i < count; i++) {
      const ty = tier.top + 18 + rnd() * (tier.base - tier.top - 26);
      const p = (ty - tier.top) / (tier.base - tier.top);
      const hw = tier.hw * (0.25 + 0.75 * p);
      const x = TREE.cx + (rnd() * 2 - 1) * hw * 0.82;
      ornaments.push({
        x,
        y: ty,
        r: 5 + rnd() * 6.5,
        sprite: Math.floor(rnd() * BALL_COLORS.length),
        ph: rnd() * Math.PI * 2,
        onT: 0.12 + rnd() * 0.55,
      });
    }
  });
  // гирлянда — две спирали по периметру
  const beads: Bead[] = [];
  const beadCount = 150;
  const treeH = TREE.base - TREE.top;
  for (let i = 0; i < beadCount; i++) {
    const t = i / (beadCount - 1);
    const y = TREE.top + 60 + t * (treeH - 110);
    const p = t;
    const widthAt = 36 + p * 205;
    const theta = t * Math.PI * 6.4;
    const front = Math.cos(theta); // >0 — передняя часть
    const x = TREE.cx + Math.sin(theta) * widthAt;
    beads.push({ t, x, y, scale: 0.55 + 0.45 * ((front + 1) / 2), z: front, ph: rnd() * Math.PI * 2 });
  }
  // искры льда на ели
  const sparkles: Sparkle[] = Array.from({ length: 65 }, () => {
    const t = rnd();
    const y = TREE.top + 40 + t * (treeH - 40);
    const hw = 24 + t * 205;
    return { x: TREE.cx + (rnd() * 2 - 1) * hw * 0.9, y, ph: rnd() * Math.PI * 2, s: 1.4 + rnd() * 2.4 };
  });
  return { flakes, stars, ornaments, beads, sparkles };
}

export function GrandEntrance({ preview = false, onComplete }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<Phase>("morph");
  const phaseRef = useRef<Phase>("morph");
  const phaseT = useRef(0);
  const timeRef = useRef(0);
  const lastRef = useRef(0);
  const camRef = useRef({ k: 1, fx: 815, fy: 252 });
  const sizeRef = useRef({ w: 800, h: 600, dpr: 1, kFit: 0.5 });
  const flashRef = useRef(0);
  const hoverRef = useRef(false);
  const skipRef = useRef(false);
  const doneRef = useRef(false);
  const smokeRef = useRef<Smoke[]>([]);
  const smokeTimer = useRef(0);
  const world = useMemo(buildWorld, []);
  const sprites = useMemo(
    () => ({
      balls: BALL_COLORS.map(([hi, mid, dark]) => makeBallSprite(hi, mid, dark)),
      glow: makeGlowSprite(),
      bead: makeBeadSprite(),
    }),
    []
  );

  const finish = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    onComplete();
  };

  const setPhaseBoth = (p: Phase) => {
    phaseRef.current = p;
    phaseT.current = 0;
    setPhase(p);
  };

  // размер canvas
  useEffect(() => {
    const canvas = canvasRef.current!;
    const resize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = w + "px";
      canvas.style.height = h + "px";
      const portrait = w / h < 1;
      const kFit = Math.min(w / SW, h / SH) * (portrait ? 1.22 : 1.02);
      sizeRef.current = { w, h, dpr, kFit };
    };
    resize();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);

  // предзагрузка шрифта Marck Script для подписи на canvas
  useEffect(() => {
    try {
      (document as Document & { fonts?: { load: (f: string) => Promise<unknown> } }).fonts?.load('46px "Marck Script"');
    } catch {
      // не страшно — fallback на cursive
    }
  }, []);

  // уменьшенное движение — сразу к финалу
  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      const id = window.setTimeout(finish, 500);
      return () => window.clearTimeout(id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── рендер ─────────────────────────────────────────────────
  useEffect(() => {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext("2d")!;
    let raf = 0;
    lastRef.current = performance.now();

    const drawGlow = (x: number, y: number, r: number, alpha: number) => {
      ctx.globalAlpha = alpha;
      ctx.drawImage(sprites.glow, x - r, y - r, r * 2, r * 2);
      ctx.globalAlpha = 1;
    };

    const drawStarPath = (cx: number, cy: number, r: number, alpha: number, rot = 0) => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rot);
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      for (let i = 0; i < 10; i++) {
        const rr = i % 2 === 0 ? r : r * 0.45;
        const a = (Math.PI / 5) * i - Math.PI / 2;
        const px = Math.cos(a) * rr;
        const py = Math.sin(a) * rr;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = "#fff8dd";
      ctx.fill();
      ctx.restore();
      ctx.globalAlpha = 1;
    };

    // ── мир: небо, горы, сугробы ─────────────────────────────
    const drawSky = (greenK: number) => {
      const { w, h } = sizeRef.current;
      // ночной синий (стартовый)
      const g1 = ctx.createLinearGradient(0, 0, 0, h);
      g1.addColorStop(0, "#030d26");
      g1.addColorStop(0.55, "#0a2140");
      g1.addColorStop(1, "#12345c");
      ctx.fillStyle = g1;
      ctx.fillRect(0, 0, w, h);
      if (greenK > 0) {
        const g2 = ctx.createLinearGradient(0, 0, 0, h);
        g2.addColorStop(0, "#03150e");
        g2.addColorStop(0.5, "#072a20");
        g2.addColorStop(0.85, "#0d4030");
        g2.addColorStop(1, "#155041");
        ctx.globalAlpha = greenK;
        ctx.fillStyle = g2;
        ctx.fillRect(0, 0, w, h);
        ctx.globalAlpha = 1;
      }
    };

    const drawStars = (t: number, greenK: number) => {
      for (const s of world.stars) {
        const a = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * 1.3 + s.ph));
        ctx.globalAlpha = a * (0.5 + 0.5 * greenK + 0.4);
        ctx.fillStyle = "#eaf6ff";
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };

    const drawAurora = (t: number, greenK: number) => {
      if (greenK <= 0.02) return;
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = 0.55 * greenK;
      ctx.lineWidth = 46;
      ctx.lineCap = "round";
      const band = (baseY: number, amp: number, freq: number, phase: number, color: string) => {
        ctx.strokeStyle = color;
        ctx.beginPath();
        for (let x = -50; x <= SW + 50; x += 28) {
          const y = baseY + Math.sin(x * freq + t * 0.35 + phase) * amp + Math.sin(x * freq * 2.7 + t * 0.2 + phase * 2) * amp * 0.35;
          if (x === -50) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      };
      band(118, 30, 0.006, 0, "rgba(64,230,170,.5)");
      band(208, 36, 0.0046, 2.1, "rgba(80,200,255,.45)");
      band(82, 22, 0.008, 4.4, "rgba(140,255,210,.35)");
      ctx.restore();
    };

    const drawMountains = (greenK: number) => {
      const ridge = (pts: number[][], color: string, alpha: number) => {
        ctx.globalAlpha = alpha;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(-50, SH);
        ctx.lineTo(-50, pts[0][1]);
        for (const [x, y] of pts) ctx.lineTo(x, y);
        ctx.lineTo(SW + 50, pts[pts.length - 1][1]);
        ctx.lineTo(SW + 50, SH);
        ctx.closePath();
        ctx.fill();
        ctx.globalAlpha = 1;
      };
      const far: number[][] = [
        [0, 470], [110, 380], [230, 468], [350, 356], [470, 472], [610, 372], [760, 478], [920, 366], [1080, 470], [1240, 380], [1400, 466], [1600, 400],
      ];
      ridge(far, greenK > 0.5 ? "#052a20" : "#051a30", 0.95);
    };

    const drawDrift = () => {
      // задний сугроб
      ctx.fillStyle = "#dcecfb";
      ctx.beginPath();
      ctx.moveTo(-50, SH);
      ctx.lineTo(-50, 790);
      ctx.quadraticCurveTo(180, 742, 420, 786);
      ctx.quadraticCurveTo(700, 722, 960, 782);
      ctx.quadraticCurveTo(1240, 730, 1650, 786);
      ctx.lineTo(1650, SH);
      ctx.closePath();
      ctx.fill();
      // передний яркий снег
      const grad = ctx.createLinearGradient(0, 760, 0, SH);
      grad.addColorStop(0, "#ffffff");
      grad.addColorStop(0.5, "#e9f4fd");
      grad.addColorStop(1, "#bcd9ef");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(-50, SH);
      ctx.lineTo(-50, 838);
      ctx.quadraticCurveTo(260, 788, 560, 828);
      ctx.quadraticCurveTo(850, 774, 1150, 826);
      ctx.quadraticCurveTo(1420, 788, 1650, 830);
      ctx.lineTo(1650, SH);
      ctx.closePath();
      ctx.fill();
    };

    // ── ель ──────────────────────────────────────────────────
    const drawTree = (t: number, lightsT: number, swayRamp: number) => {
      const sway = Math.sin(timeRef.current * 0.55) * 0.013 * swayRamp;
      ctx.save();
      ctx.translate(TREE.cx, TREE.base);
      ctx.rotate(sway);
      ctx.translate(-TREE.cx, -TREE.base);

      // ствол
      ctx.fillStyle = "#0d2438";
      ctx.fillRect(TREE.cx - 15, TREE.base - 46, 30, 60);

      const tiers = [
        { top: 330, base: 566, hw: 228 },
        { top: 234, base: 438, hw: 174 },
        { top: 142, base: 320, hw: 126 },
        { top: 46, base: 222, hw: 78 },
      ];
      // мягкий контурный свет (ледяное свечение за елью)
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      drawGlow(TREE.cx, 400, 340, 0.12 + 0.1 * clamp01(lightsT / 2));
      ctx.restore();

      tiers.forEach((tier) => {
        const { top, base, hw } = tier;
        // заливка яруса
        const grad = ctx.createLinearGradient(0, top, 0, base);
        grad.addColorStop(0, "#2b6da0");
        grad.addColorStop(0.35, "#1a4470");
        grad.addColorStop(1, "#0a2138");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(TREE.cx, top);
        // левый скат
        ctx.quadraticCurveTo(TREE.cx - hw * 0.36, top + (base - top) * 0.42, TREE.cx - hw, base);
        // фестончатый нижний край (ветви свисают)
        const scallops = Math.floor((hw * 2) / 44);
        for (let i = 0; i <= scallops; i++) {
          const sx = TREE.cx - hw + ((2 * hw) / scallops) * i;
          const dip = i % 2 === 0 ? 15 : 6;
          ctx.quadraticCurveTo(sx + hw / scallops, base + dip, sx + (2 * hw) / scallops, base);
        }
        // правый скат
        ctx.quadraticCurveTo(TREE.cx + hw * 0.36, top + (base - top) * 0.42, TREE.cx, top);
        ctx.closePath();
        ctx.fill();
        // снежная кромка ветвей
        ctx.strokeStyle = "rgba(240,250,255,.5)";
        ctx.lineWidth = 5;
        ctx.lineCap = "round";
        ctx.beginPath();
        for (let i = 0; i <= scallops; i++) {
          const sx = TREE.cx - hw + ((2 * hw) / scallops) * i;
          const dip = i % 2 === 0 ? 14 : 5;
          if (i === 0) ctx.moveTo(sx, base - 2);
          ctx.quadraticCurveTo(sx + hw / scallops, base + dip - 3, sx + (2 * hw) / scallops, base - 2);
        }
        ctx.stroke();
        // ледяные блики на ветвях
        ctx.strokeStyle = "rgba(140,215,255,.28)";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(TREE.cx - hw * 0.62, top + (base - top) * 0.52);
        ctx.quadraticCurveTo(TREE.cx, top + (base - top) * 0.62, TREE.cx + hw * 0.62, top + (base - top) * 0.52);
        ctx.stroke();
      });

      // искры льда
      for (const sp of world.sparkles) {
        const a = Math.pow(Math.max(0, Math.sin(t * 1.6 + sp.ph)), 3) * (0.25 + 0.75 * clamp01(lightsT / 2.4));
        if (a <= 0.03) continue;
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        drawGlow(sp.x, sp.y, sp.s * 3.4, a * 0.9);
        ctx.restore();
      }

      // игрушки (шары)
      world.ornaments.forEach((o) => {
        const on = smooth(clamp01((lightsT - o.onT * 1.6) / 0.9));
        ctx.globalAlpha = 0.55 + 0.45 * on;
        const size = o.r * 2;
        ctx.drawImage(sprites.balls[o.sprite], o.x - o.r, o.y - o.r, size, size);
        // колпачок
        ctx.globalAlpha *= 0.9;
        ctx.fillStyle = "#d8c690";
        ctx.fillRect(o.x - o.r * 0.32, o.y - o.r - 2.6, o.r * 0.64, 3);
        if (on > 0.4) {
          ctx.save();
          ctx.globalCompositeOperation = "lighter";
          drawGlow(o.x, o.y, o.r * 2.1, (on - 0.4) * 0.75 * (0.75 + 0.25 * Math.sin(t * 2.2 + o.ph)));
          ctx.restore();
        }
        ctx.globalAlpha = 1;
      });

      // гирлянда (задняя нить, затем передняя)
      const drawBeads = (back: boolean) => {
        for (const bead of world.beads) {
          if (back ? bead.z >= 0 : bead.z < 0) continue;
          const sweep = clamp01((lightsT - bead.t * 1.1) / 0.65);
          const twinkle = 0.72 + 0.28 * Math.sin(t * 3.1 + bead.ph);
          const on = smooth(sweep) * twinkle;
          const r = (2.6 + 3.1 * bead.scale) * (on > 0 ? 1 + on * 0.25 : 1);
          if (on > 0.03) {
            ctx.save();
            ctx.globalAlpha = (back ? 0.35 : 1) * (0.35 + 0.65 * on);
            ctx.globalCompositeOperation = "lighter";
            const ds = r * 2.1;
            ctx.drawImage(sprites.bead, bead.x - ds / 2, bead.y - ds / 2, ds, ds);
            ctx.restore();
          } else {
            ctx.globalAlpha = back ? 0.3 : 0.75;
            ctx.fillStyle = "#2c3d55";
            ctx.beginPath();
            ctx.arc(bead.x, bead.y, r * 0.8, 0, Math.PI * 2);
            ctx.fill();
            ctx.globalAlpha = 1;
          }
        }
      };
      drawBeads(true);
      drawBeads(false);

      // звезда на макушке
      const starOn = smooth(clamp01((lightsT - 1.15) / 0.7));
      // макушка-шпилик
      ctx.fillStyle = "#284a6e";
      ctx.fillRect(TREE.cx - 3, TREE.top - 14, 6, 18);
      if (starOn > 0.02) {
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        drawGlow(TREE.cx, TREE.top - 22, 120 * starOn, 0.85 * starOn);
        // лучи
        ctx.translate(TREE.cx, TREE.top - 22);
        ctx.rotate(t * 0.22);
        for (let i = 0; i < 4; i++) {
          ctx.rotate(Math.PI / 4);
          const grad = ctx.createLinearGradient(0, 0, 90, 0);
          grad.addColorStop(0, `rgba(255,246,205,${0.75 * starOn})`);
          grad.addColorStop(1, "rgba(255,246,205,0)");
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.moveTo(0, -3.4);
          ctx.lineTo(88, 0);
          ctx.lineTo(0, 3.4);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
      }
      drawStarPath(TREE.cx, TREE.top - 22, 22, 0.25 + 0.75 * starOn, t * 0.22);

      ctx.restore();
    };

    // ── дома ─────────────────────────────────────────────────
    const drawHouse = (
      hx: number,
      w: number,
      h: number,
      roofH: number,
      opts: { lit: number; special?: boolean; hoverGlow?: number; tint?: number }
    ) => {
      const lit = opts.lit;
      const base = GROUND_Y + 4;
      const left = hx - w / 2;
      const top = base - h;
      const tint = opts.tint ?? 0;
      const bodyTop = ["#2b4364", "#31496c", "#27395a"][tint];
      const bodyBot = ["#141f36", "#182642", "#101b30"][tint];

      // труба (у обычных домов справа)
      ctx.fillStyle = "#1a2f4e";
      ctx.fillRect(hx + w * 0.18, top - roofH * 0.55, w * 0.14, roofH * 0.62);
      ctx.fillStyle = "#eef7ff";
      ctx.fillRect(hx + w * 0.155, top - roofH * 0.55 - 6, w * 0.19, 7);

      // стены
      const bg = ctx.createLinearGradient(0, top, 0, base);
      bg.addColorStop(0, bodyTop);
      bg.addColorStop(1, bodyBot);
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.roundRect(left, top, w, h, 7);
      ctx.fill();
      // морозные узоры по углам
      ctx.strokeStyle = "rgba(210,235,255,.16)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(left + 2, top + h * 0.3);
      ctx.lineTo(left + 2, base - 2);
      ctx.moveTo(left + w - 2, top + h * 0.3);
      ctx.lineTo(left + w - 2, base - 2);
      ctx.stroke();

      // крыша
      const roofGrad = ctx.createLinearGradient(0, top - roofH, 0, top);
      roofGrad.addColorStop(0, "#3a5f92");
      roofGrad.addColorStop(0.55, "#223c63");
      roofGrad.addColorStop(1, "#131f38");
      ctx.fillStyle = roofGrad;
      ctx.beginPath();
      ctx.moveTo(left - 13, top + 2);
      ctx.lineTo(hx, top - roofH);
      ctx.lineTo(left + w + 13, top + 2);
      ctx.closePath();
      ctx.fill();
      // снег на крыше (толстая белая линия + фестоны)
      ctx.strokeStyle = "#f4fbff";
      ctx.lineCap = "round";
      ctx.lineWidth = 9;
      ctx.beginPath();
      ctx.moveTo(left - 12, top - 2);
      ctx.lineTo(hx, top - roofH - 3);
      ctx.lineTo(left + w + 12, top - 2);
      ctx.stroke();
      ctx.fillStyle = "#f4fbff";
      const scallops = 6;
      for (let i = 0; i <= scallops; i++) {
        const sx = left - 12 + ((w + 24) / scallops) * i;
        ctx.beginPath();
        ctx.arc(sx, top + 2, 5.4, 0, Math.PI);
        ctx.fill();
      }

      // окна
      const winW = w * 0.17;
      const winH = winW * 1.15;
      const winY = top + h * 0.3;
      const mullion = (wx: number, wy: number) => {
        ctx.strokeStyle = lit > 0.5 ? "rgba(120,70,10,.8)" : "rgba(160,200,240,.25)";
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(wx + winW / 2, wy);
        ctx.lineTo(wx + winW / 2, wy + winH);
        ctx.moveTo(wx, wy + winH / 2);
        ctx.lineTo(wx + winW, wy + winH / 2);
        ctx.stroke();
      };
      const drawWindow = (wx: number, wy: number, litK: number) => {
        if (litK > 0.05) {
          ctx.save();
          ctx.globalCompositeOperation = "lighter";
          drawGlow(wx + winW / 2, wy + winH / 2, winW * 2.6, litK * 0.7);
          ctx.restore();
        }
        const wg = ctx.createLinearGradient(0, wy, 0, wy + winH);
        if (litK > 0.05) {
          wg.addColorStop(0, `rgba(255,226,150,${0.35 + 0.65 * litK})`);
          wg.addColorStop(1, `rgba(255,166,66,${0.35 + 0.65 * litK})`);
        } else {
          wg.addColorStop(0, "#16283f");
          wg.addColorStop(1, "#0c1626");
        }
        ctx.fillStyle = wg;
        ctx.beginPath();
        ctx.roundRect(wx, wy, winW, winH, 4);
        ctx.fill();
        ctx.strokeStyle = litK > 0.5 ? "#5c3a10" : "rgba(150,195,235,.3)";
        ctx.lineWidth = 1.6;
        ctx.stroke();
        mullion(wx, wy);
      };
      drawWindow(left + w * 0.16, winY, lit);
      drawWindow(left + w * 0.67, winY, lit);

      // дверь
      const doorW = w * 0.3;
      const doorH = h * 0.52;
      const doorX = hx - doorW / 2;
      const doorY = base - doorH;
      const dg = ctx.createLinearGradient(0, doorY, 0, base);
      dg.addColorStop(0, "#2c4a76");
      dg.addColorStop(1, "#182c4c");
      ctx.fillStyle = dg;
      ctx.beginPath();
      ctx.moveTo(doorX, base);
      ctx.lineTo(doorX, doorY + doorW * 0.28);
      ctx.quadraticCurveTo(hx, doorY - doorW * 0.1, doorX + doorW, doorY + doorW * 0.28);
      ctx.lineTo(doorX + doorW, base);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = "rgba(150,195,235,.35)";
      ctx.lineWidth = 1.5;
      ctx.stroke();
      // ручка и венок
      ctx.fillStyle = "#d8c690";
      ctx.beginPath();
      ctx.arc(doorX + doorW * 0.78, base - doorH * 0.48, 1.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#2e7d4f";
      ctx.lineWidth = 4.2;
      ctx.beginPath();
      ctx.arc(hx, doorY + doorH * 0.32, doorW * 0.2, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = "#e04848";
      for (let i = 0; i < 5; i++) {
        const a = (Math.PI * 2 * i) / 5 - Math.PI / 2;
        ctx.beginPath();
        ctx.arc(hx + Math.cos(a) * doorW * 0.2, doorY + doorH * 0.32 + Math.sin(a) * doorW * 0.2, 1.5, 0, Math.PI * 2);
        ctx.fill();
      }

      if (opts.special) {
        // чердачное сердечко-окно у особенного домика
        const hy = top - roofH * 0.52;
        const hs = w * 0.078;
        const heart = (cx: number, cy: number, s: number) => {
          ctx.beginPath();
          ctx.moveTo(cx, cy + s * 0.9);
          ctx.bezierCurveTo(cx - s * 1.35, cy - s * 0.15, cx - s * 0.72, cy - s * 1.05, cx, cy - s * 0.35);
          ctx.bezierCurveTo(cx + s * 0.72, cy - s * 1.05, cx + s * 1.35, cy - s * 0.15, cx, cy + s * 0.9);
          ctx.closePath();
        };
        if (lit > 0.05) {
          ctx.save();
          ctx.globalCompositeOperation = "lighter";
          drawGlow(hx, hy, 60 * lit * (opts.hoverGlow ?? 1), 0.8 * lit);
          ctx.restore();
        }
        heart(hx, hy, hs);
        ctx.fillStyle = lit > 0.05 ? `rgba(255,120,150,${0.5 + 0.5 * lit})` : "#231626";
        ctx.fill();
        ctx.strokeStyle = "rgba(255,190,210,.5)";
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }
    };

    const drawLantern = (x: number, lit: number) => {
      const base = GROUND_Y + 8;
      const topY = base - 118;
      // столбик
      ctx.fillStyle = "#101f33";
      ctx.fillRect(x - 3, topY + 26, 6, 92);
      // фонарь
      ctx.beginPath();
      ctx.moveTo(x - 12, topY + 30);
      ctx.lineTo(x - 8, topY + 2);
      ctx.lineTo(x + 8, topY + 2);
      ctx.lineTo(x + 12, topY + 30);
      ctx.closePath();
      const lg = ctx.createLinearGradient(0, topY, 0, topY + 30);
      if (lit > 0.05) {
        lg.addColorStop(0, `rgba(255,232,160,${0.4 + 0.6 * lit})`);
        lg.addColorStop(1, `rgba(255,176,60,${0.35 + 0.65 * lit})`);
      } else {
        lg.addColorStop(0, "#22364f");
        lg.addColorStop(1, "#131f33");
      }
      ctx.fillStyle = lg;
      ctx.fill();
      ctx.strokeStyle = "#0c1826";
      ctx.lineWidth = 2;
      ctx.stroke();
      // колпачок
      ctx.fillStyle = "#0c1826";
      ctx.fillRect(x - 9, topY - 4, 18, 6);
      if (lit > 0.05) {
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        drawGlow(x, topY + 16, 72 * lit, 0.75 * lit);
        // свет на снег под фонарём
        const gg = ctx.createRadialGradient(x, base + 4, 2, x, base + 4, 74);
        gg.addColorStop(0, `rgba(255,214,120,${0.5 * lit})`);
        gg.addColorStop(1, "rgba(255,214,120,0)");
        ctx.fillStyle = gg;
        ctx.save();
        ctx.translate(x, base + 4);
        ctx.scale(1, 0.32);
        ctx.beginPath();
        ctx.arc(0, 0, 74, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        ctx.restore();
      }
    };

    // ── морф из таймера в шары ───────────────────────────────
    const drawMorphScene = (t: number, alpha = 1) => {
      const { w, h } = sizeRef.current;
      ctx.save();
      ctx.globalAlpha = alpha;
      // фон
      const bg = ctx.createLinearGradient(0, 0, 0, h);
      bg.addColorStop(0, "#040e28");
      bg.addColorStop(0.6, "#0a1f3d");
      bg.addColorStop(1, "#123058");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);
      // радиальное свечение в центре
      const glow = ctx.createRadialGradient(w / 2, h * 0.42, 10, w / 2, h * 0.42, Math.max(w, h) * 0.75);
      glow.addColorStop(0, "rgba(70,140,230,.3)");
      glow.addColorStop(1, "rgba(70,140,230,0)");
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, w, h);

      // падающий снег
      for (const f of world.flakes) {
        ctx.globalAlpha = alpha * 0.9;
        ctx.fillStyle = "#fff";
        ctx.beginPath();
        ctx.arc((f.x / SW) * w, (f.y / SH) * h, f.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = alpha;

      // морозная ветка сверху
      ctx.strokeStyle = "#16294a";
      ctx.lineCap = "round";
      ctx.lineWidth = 26;
      ctx.beginPath();
      ctx.moveTo(-40, h * 0.16);
      ctx.quadraticCurveTo(w * 0.3, h * 0.29, w * 0.56, h * 0.2);
      ctx.quadraticCurveTo(w * 0.78, h * 0.13, w + 40, h * 0.22);
      ctx.stroke();
      ctx.strokeStyle = "#223c66";
      ctx.lineWidth = 15;
      ctx.beginPath();
      ctx.moveTo(-40, h * 0.148);
      ctx.quadraticCurveTo(w * 0.3, h * 0.268, w * 0.56, h * 0.178);
      ctx.quadraticCurveTo(w * 0.78, h * 0.108, w + 40, h * 0.198);
      ctx.stroke();
      // снежная кромка на ветке
      ctx.strokeStyle = "rgba(245,252,255,.9)";
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(-40, h * 0.135);
      ctx.quadraticCurveTo(w * 0.3, h * 0.255, w * 0.56, h * 0.165);
      ctx.quadraticCurveTo(w * 0.78, h * 0.095, w + 40, h * 0.185);
      ctx.stroke();

      const positions = [0.3, 0.433, 0.566, 0.7];
      const branchY = (x: number) => {
        const u = x / w;
        // та же дуга (приблизительно через три участка)
        if (u < 0.56) {
          const p = u / 0.56;
          return lerp(h * 0.16, h * 0.2, p * p * (3 - 2 * p)) + Math.sin(u * 9) * 4;
        }
        const p = (u - 0.56) / 0.44;
        return lerp(h * 0.2, h * 0.19, p) + Math.sin(u * 9) * 4;
      };

      for (let i = 0; i < 4; i++) {
        const u = clamp01((t - i * 0.24) / 1.75);
        const m = easeInOutCubic(u);
        const cx = positions[i] * w;
        const by = branchY(cx) + 10;
        const size = lerp(Math.min(w, h) * 0.115, Math.min(w, h) * 0.088, m);
        const radius = lerp(size * 0.24, size / 2, m);
        const swing = Math.sin(timeRef.current * 1.35 + i * 1.35) * 0.075 * (0.35 + 0.65 * m);
        const hangLen = size * 0.42 + 16;

        ctx.save();
        ctx.translate(cx, by);
        ctx.rotate(swing);
        // нить подвеса
        ctx.strokeStyle = `rgba(200,225,250,${0.25 + 0.6 * m})`;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(0, hangLen);
        ctx.stroke();
        ctx.translate(0, hangLen + size / 2);

        // тайл-шарик
        if (m < 0.98) {
          const a = 1 - m;
          // подписи (ДНИ / ЧАСЫ / ...)
          ctx.globalAlpha = alpha * a * 0.75;
          ctx.fillStyle = "#bfe0ff";
          ctx.font = `700 ${Math.max(9, size * 0.09)}px Nunito, sans-serif`;
          ctx.textAlign = "center";
          ctx.fillText(SCALLOPS_TILE[i], 0, -size * 0.62);
          ctx.globalAlpha = alpha;
        }

        // тело
        const tileGrad = ctx.createLinearGradient(-size / 2, -size / 2, size / 2, size / 2);
        tileGrad.addColorStop(0, mixColor([86, 130, 190], [84, 88, 97], m));
        tileGrad.addColorStop(0.5, mixColor([39, 66, 108], [48, 52, 60], m));
        tileGrad.addColorStop(1, mixColor([18, 35, 66], [30, 33, 40], m));
        ctx.fillStyle = tileGrad;
        ctx.beginPath();
        ctx.roundRect(-size / 2, -size / 2, size, size, radius);
        ctx.fill();
        ctx.strokeStyle = mixColor([130, 180, 235], [110, 116, 126], m);
        ctx.lineWidth = 2;
        ctx.stroke();

        // цифра «00»
        if (m < 0.96) {
          ctx.globalAlpha = alpha * (1 - m);
          ctx.fillStyle = "#eaf6ff";
          ctx.font = `900 ${size * 0.42}px Nunito, sans-serif`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText("00", 0, size * 0.03);
          ctx.textBaseline = "alphabetic";
          ctx.globalAlpha = alpha;
        }

        // горизонтальный блик шара
        ctx.globalAlpha = alpha * (0.25 + 0.45 * m);
        ctx.fillStyle = "rgba(255,255,255,.55)";
        ctx.beginPath();
        ctx.ellipse(-size * 0.18, -size * 0.2, size * 0.16, size * 0.07, -0.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = alpha;

        // колпачок и подвес
        if (m > 0.02) {
          ctx.globalAlpha = alpha * m;
          ctx.fillStyle = "#cbb877";
          ctx.fillRect(-size * 0.13, -size / 2 - 6, size * 0.26, 7);
          ctx.globalAlpha = alpha;
        }

        ctx.restore();
      }
      ctx.restore();
    };

    const mixColor = (a: [number, number, number], b: [number, number, number], t: number) =>
      `rgb(${Math.round(lerp(a[0], b[0], t))},${Math.round(lerp(a[1], b[1], t))},${Math.round(lerp(a[2], b[2], t))})`;

    // ── главный цикл ─────────────────────────────────────────
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const dt = Math.min(0.05, (now - lastRef.current) / 1000);
      lastRef.current = now;
      timeRef.current += dt;
      phaseT.current += dt;
      const t = phaseT.current;
      const time = timeRef.current;

      // переходы фаз
      if (phaseRef.current === "morph" && t >= 3.05) {
        setPhaseBoth("pullout");
      } else if (phaseRef.current === "pullout" && t >= 7.4) {
        setPhaseBoth("lights");
        try {
          sound.playRevealChord();
        } catch {
          // звук не критичен
        }
      } else if (phaseRef.current === "lights" && t >= 4.3) {
        setPhaseBoth("invite");
      } else if (phaseRef.current === "approach" && t >= 4.7) {
        setPhaseBoth("done");
        finish();
        return;
      }

      // снег всегда падает
      for (const f of world.flakes) {
        f.y += f.vy * dt;
        f.x += Math.sin(time * 0.7 + f.ph) * f.drift * dt;
        if (f.y > SH + 6) {
          f.y = -6;
          f.x = Math.random() * SW;
        }
        if (f.x > SW + 8) f.x = -8;
        if (f.x < -8) f.x = SW + 8;
      }

      // пар из трубы особенного домика
      smokeTimer.current += dt;
      if (smokeTimer.current > 0.34 && phaseRef.current !== "morph") {
        smokeTimer.current = 0;
        smokeRef.current.push({
          x: SPECIAL.x + SPECIAL.w * 0.25,
          y: GROUND_Y + 4 - SPECIAL.h - SPECIAL.roof * 0.75,
          vy: -16 - Math.random() * 8,
          age: 0,
          drift: (Math.random() - 0.5) * 12,
        });
      }
      smokeRef.current = smokeRef.current
        .map((s) => ({ ...s, y: s.y + s.vy * dt, x: s.x + s.drift * dt, age: s.age + dt }))
        .filter((s) => s.age < 3.4);

      const { w, h, dpr, kFit } = sizeRef.current;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const phase = phaseRef.current;

      // ── фаза MORPH: только крупный план ────────────────────
      if (phase === "morph") {
        drawMorphScene(t, 1);
        return;
      }

      // ── камера для остальных фаз ───────────────────────────
      let k = kFit;
      let fx = 800;
      let fy = 445;
      let greenK = 0;

      if (phase === "pullout") {
        const p = easeInOutCubic(clamp01(t / 7.4));
        const k0 = (Math.min(w, h) * 1.05) / 300;
        k = lerp(k0, kFit, p);
        fx = lerp(815, 800, p);
        fy = lerp(248, 445, p);
        greenK = smooth(clamp01(t / 3.4));
      } else if (phase === "lights") {
        greenK = 1;
        const breathe = 1 + Math.sin(t * 1.15) * 0.012;
        k = kFit * breathe;
        fx = 800;
        fy = 445;
      } else if (phase === "invite") {
        greenK = 1;
        k = kFit * (1 + Math.sin(t * 0.8) * 0.008);
        fx = 800 + Math.sin(t * 0.42) * 10;
        fy = 445;
      } else if (phase === "approach") {
        greenK = 1;
        const p = easeInOutCubic(clamp01(t / 4.7));
        const kEnd = (Math.min(w, h) * 0.96) / 210;
        k = lerp(kFit, kEnd, p);
        fx = lerp(800, SPECIAL_DOOR.x, p);
        fy = lerp(445, SPECIAL_DOOR.y + 6, p);
        flashRef.current = smooth(clamp01((t / 4.7 - 0.62) / 0.38));
      }
      camRef.current = { k, fx, fy };

      // морф остаётся как уходящий слой в начале отъезда
      const morphFade = phase === "pullout" ? clamp01(1 - t / 0.7) : 0;

      drawSky(greenK);
      // звёзды видны, пока темно/зелёное небо
      drawStars(time, greenK);
      drawAurora(time, greenK);

      // применение камеры
      ctx.save();
      ctx.translate(w / 2, h / 2);
      ctx.scale(k, k);
      ctx.translate(-fx, -fy);

      drawMountains(greenK);
      drawDrift();

      // огни внутри в зависимости от фазы
      const lightsT = phase === "lights" ? t : phase === "invite" || phase === "approach" || phase === "done" ? 99 : 0;
      const swayRamp = phase === "lights" ? clamp01(t / 3.2) : phase === "invite" || phase === "approach" ? 1 : 0;

      drawTree(time, lightsT, swayRamp);

      // домики: слева направо, особенный последним (он впереди)
      const houseLit = (i: number) => {
        if (lightsT >= 99) return 1;
        return smooth(clamp01((lightsT - (1.5 + i * 0.3)) / 0.8));
      };
      drawHouse(HOUSES[0].x, HOUSES[0].w, HOUSES[0].h, HOUSES[0].roof, { lit: houseLit(0), tint: HOUSES[0].tint });
      drawHouse(HOUSES[1].x, HOUSES[1].w, HOUSES[1].h, HOUSES[1].roof, { lit: houseLit(1), tint: HOUSES[1].tint });
      drawHouse(HOUSES[2].x, HOUSES[2].w, HOUSES[2].h, HOUSES[2].roof, { lit: houseLit(2), tint: HOUSES[2].tint });
      drawHouse(HOUSES[3].x, HOUSES[3].w, HOUSES[3].h, HOUSES[3].roof, { lit: houseLit(3), tint: HOUSES[3].tint });
      drawHouse(HOUSES[4].x, HOUSES[4].w, HOUSES[4].h, HOUSES[4].roof, { lit: houseLit(4), tint: HOUSES[4].tint });
      drawHouse(HOUSES[5].x, HOUSES[5].w, HOUSES[5].h, HOUSES[5].roof, { lit: houseLit(5), tint: HOUSES[5].tint });
      // особенный домик подсвечен сильнее
      const hoverBoost = phase === "invite" ? (hoverRef.current ? 1 : 0.55 + 0.25 * Math.sin(time * 2.4)) : 1;
      drawHouse(SPECIAL.x, SPECIAL.w, SPECIAL.h, SPECIAL.roof, {
        lit: houseLit(6),
        special: true,
        hoverGlow: hoverBoost,
        tint: 0,
      });

      // дым из трубы особенного домика
      for (const s of smokeRef.current) {
        ctx.globalAlpha = Math.max(0, 0.55 * (1 - s.age / 3.4));
        ctx.fillStyle = "#e8f2fa";
        ctx.beginPath();
        ctx.arc(s.x, s.y, 3.4 + s.age * 2.6, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // фонари
      LANTERNS.forEach((lx, i) => {
        const on = lightsT >= 99 ? 1 : smooth(clamp01((lightsT - (1.9 + i * 0.5)) / 0.8));
        drawLantern(lx, on);
      });

      // падающий снег в мире
      for (const f of world.flakes) {
        ctx.globalAlpha = 0.9;
        ctx.fillStyle = "#fff";
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      ctx.restore(); // конец камеры

      // на портретах мир не достаёт до низа экрана — достраиваем передний план:
      // низкая сугробная волна + тёплые боке-огоньки «дальней деревни» внизу
      const screenBottom = (SH - camRef.current.fy) * camRef.current.k + h / 2;
      if (screenBottom < h && phase !== "approach") {
        const rndBokeh = [
          { fx: 0.12, fy: 0.32, r: 46, a: 0.1 },
          { fx: 0.3, fy: 0.62, r: 34, a: 0.13 },
          { fx: 0.52, fy: 0.38, r: 52, a: 0.09 },
          { fx: 0.74, fy: 0.66, r: 30, a: 0.12 },
          { fx: 0.9, fy: 0.3, r: 40, a: 0.1 },
        ];
        const fillH = h - screenBottom + 40;
        // базовый слой — гарантированно закрывает прямой стык мирового холста
        const gb = ctx.createLinearGradient(0, screenBottom - 2, 0, h);
        gb.addColorStop(0, "#9db4cd");
        gb.addColorStop(0.5, "#4a5a7c");
        gb.addColorStop(1, "#1d2438");
        ctx.fillStyle = gb;
        ctx.fillRect(0, screenBottom - 2, w, h - screenBottom + 2);
        // волна переднего сугроба поверх стыка
        const g = ctx.createLinearGradient(0, screenBottom - 26, 0, h);
        g.addColorStop(0, "#c3d6e9");
        g.addColorStop(0.45, "#63779b");
        g.addColorStop(1, "#232c47");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(0, h);
        ctx.lineTo(0, screenBottom - 2);
        ctx.quadraticCurveTo(w * 0.18, screenBottom - 22, w * 0.38, screenBottom + 2);
        ctx.quadraticCurveTo(w * 0.58, screenBottom + 8, w * 0.78, screenBottom - 6);
        ctx.quadraticCurveTo(w * 0.9, screenBottom - 18, w, screenBottom + 2);
        ctx.lineTo(w, h);
        ctx.closePath();
        ctx.fill();
        // гребец волны — тонкий морозный блик
        ctx.strokeStyle = "rgba(255,255,255,.45)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(0, screenBottom - 2);
        ctx.quadraticCurveTo(w * 0.18, screenBottom - 22, w * 0.38, screenBottom + 2);
        ctx.quadraticCurveTo(w * 0.58, screenBottom + 18, w * 0.78, screenBottom - 6);
        ctx.quadraticCurveTo(w * 0.9, screenBottom - 18, w, screenBottom + 2);
        ctx.stroke();
        // тёплые боке-огоньки «дальнего посёлка»
        for (const b of rndBokeh) {
          const bx = b.fx * w;
          const by = screenBottom + b.fy * fillH;
          const bg2 = ctx.createRadialGradient(bx, by, 0, bx, by, b.r);
          bg2.addColorStop(0, `rgba(255,196,110,${b.a})`);
          bg2.addColorStop(1, "rgba(255,196,110,0)");
          ctx.fillStyle = bg2;
          ctx.beginPath();
          ctx.arc(bx, by, b.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // ── приглашение: стрелка и надпись в экранных координатах ──
      // (всегда одинакового размера — и на телефоне, и на десктопе)
      if (phase === "invite") {
        const bob = Math.sin(time * 2.1) * 6;
        const roofTopWorld = GROUND_Y + 4 - SPECIAL.h - SPECIAL.roof;
        const sx = (SPECIAL.x - camRef.current.fx) * camRef.current.k + w / 2;
        const sy = (roofTopWorld - camRef.current.fy) * camRef.current.k + h / 2;
        const compact = w < 560;
        const arrowW = compact ? 52 : 64;
        const baseY = sy - (compact ? 66 : 84) + bob;
        const tipY = sy - 8;
        const tipX = sx + 4;
        const startX = tipX - arrowW;

        // стрелка (рисованная дуга вниз к домику)
        ctx.save();
        ctx.strokeStyle = "#ffe9a8";
        ctx.lineWidth = compact ? 4.5 : 5.5;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.shadowColor = "rgba(255,220,130,.9)";
        ctx.shadowBlur = 14;
        ctx.beginPath();
        ctx.moveTo(startX, baseY);
        ctx.quadraticCurveTo(tipX - arrowW * 0.18, baseY + (tipY - baseY) * 0.55, tipX, tipY);
        ctx.stroke();
        // наконечник
        ctx.beginPath();
        ctx.moveTo(tipX - 15, tipY - 15);
        ctx.lineTo(tipX, tipY);
        ctx.lineTo(tipX + 13.5, tipY - 12);
        ctx.stroke();
        ctx.restore();

        // надпись «нажми» над стрелкой, слева — гарантированно влезает и на телефоне
        const pulse = 1 + Math.sin(time * 2.6) * 0.055;
        ctx.save();
        ctx.translate(startX, baseY - 12);
        ctx.rotate(-0.06);
        ctx.scale(pulse, pulse);
        ctx.font = `${compact ? 30 : 40}px "Marck Script", cursive`;
        ctx.textAlign = "left";
        ctx.fillStyle = "#ffedb8";
        ctx.shadowColor = "rgba(255,210,110,.85)";
        ctx.shadowBlur = 16;
        ctx.fillText("нажми", 0, 0);
        ctx.restore();
      }

      // уходящий слой морф-сцены
      if (morphFade > 0) {
        drawMorphScene(7, morphFade);
      }

      // виньетка
      const vg = ctx.createRadialGradient(w / 2, h * 0.46, Math.min(w, h) * 0.34, w / 2, h * 0.5, Math.max(w, h) * 0.78);
      vg.addColorStop(0, "rgba(2,8,24,0)");
      vg.addColorStop(1, "rgba(2,8,24,.6)");
      ctx.fillStyle = vg;
      ctx.fillRect(0, 0, w, h);

      // белая вспышка при въезде в домик
      if (flashRef.current > 0) {
        ctx.globalAlpha = flashRef.current;
        ctx.fillStyle = "#f4fbff";
        ctx.fillRect(0, 0, w, h);
        ctx.globalAlpha = 1;
      }
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sprites, world]);

  // клик по особенному домику
  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (phaseRef.current !== "invite") return;
    const rect = canvasRef.current!.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    const { k, fx, fy } = camRef.current;
    const { w, h } = sizeRef.current;
    const wx = (px - w / 2) / k + fx;
    const wy = (py - h / 2) / k + fy;
    const left = SPECIAL.x - SPECIAL.w / 2 - 26;
    const right = SPECIAL.x + SPECIAL.w / 2 + 26;
    const top = GROUND_Y + 4 - SPECIAL.h - SPECIAL.roof - 20;
    if (wx >= left && wx <= right && wy >= top && wy <= GROUND_Y + 10) {
      try {
        sound.playEnvelopeOpen();
      } catch {
        // тихо
      }
      setPhaseBoth("approach");
    }
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (phaseRef.current !== "invite") {
      if (hoverRef.current) {
        hoverRef.current = false;
        canvasRef.current!.style.cursor = "";
      }
      return;
    }
    const rect = canvasRef.current!.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    const { k, fx, fy } = camRef.current;
    const { w, h } = sizeRef.current;
    const wx = (px - w / 2) / k + fx;
    const wy = (py - h / 2) / k + fy;
    const left = SPECIAL.x - SPECIAL.w / 2 - 26;
    const right = SPECIAL.x + SPECIAL.w / 2 + 26;
    const top = GROUND_Y + 4 - SPECIAL.h - SPECIAL.roof - 20;
    const inside = wx >= left && wx <= right && wy >= top && wy <= GROUND_Y + 10;
    hoverRef.current = inside;
    canvasRef.current!.style.cursor = inside ? "pointer" : "";
  };

  const skip = () => {
    skipRef.current = true;
    try {
      sound.playClick();
    } catch {
      // тихо
    }
    setPhaseBoth("done");
    finish();
  };

  return (
    <div ref={wrapRef} className="relative h-[100svh] w-full overflow-hidden bg-[#040e28]">
      <canvas
        ref={canvasRef}
        className="absolute inset-0 block"
        onClick={handleClick}
        onMouseMove={handleMouseMove}
        aria-label="Анимация открытия тайного Санты"
      />
      {phase !== "approach" && phase !== "done" && (
        <button
          type="button"
          onClick={skip}
          className="absolute right-4 top-16 z-10 rounded-full border border-white/20 bg-white/10 px-4 py-2 text-[12px] font-bold uppercase tracking-[0.18em] text-sky-100/80 transition hover:bg-white/20 hover:text-white"
        >
          пропустить ›
        </button>
      )}
      {preview && (
        <div className="pointer-events-none absolute left-4 top-4 z-10 rounded-full border border-amber-200/40 bg-amber-400/15 px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-[0.22em] text-amber-100/90">
          предпросмотр из админки
        </div>
      )}
    </div>
  );
}
