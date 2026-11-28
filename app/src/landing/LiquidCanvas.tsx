import { useEffect, useRef } from "react";

/**
 * A slow liquid gradient in teal, cyan and mint, warped by domain-warped
 * noise. The pointer pushes the liquid; it settles back when left alone.
 * Faded into the white page from one corner. Falls back to a static CSS
 * gradient where WebGL is unavailable or motion is reduced.
 */
const FRAG = `
precision highp float;
uniform vec2 uRes;
uniform float uTime;
uniform vec2 uMouse;
uniform float uPush;

float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1,0)), u.x), mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), u.x), u.y);
}
float fbm(vec2 p){
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.03 + 17.0; a *= 0.5; }
  return v;
}

void main(){
  vec2 uv = gl_FragCoord.xy / uRes;
  vec2 p = uv * vec2(uRes.x / uRes.y, 1.0);
  float t = uTime * 0.045;

  // The pointer bends the field around it.
  vec2 m = uMouse * vec2(uRes.x / uRes.y, 1.0);
  vec2 d = p - m;
  float r = exp(-dot(d, d) * 9.0) * uPush;
  p += normalize(d + 1e-4) * r * 0.18;

  vec2 q = vec2(fbm(p * 1.6 + t), fbm(p * 1.6 - t + 4.3));
  vec2 w = vec2(fbm(p * 1.9 + 3.0 * q + vec2(1.7, 9.2) + t * 1.3), fbm(p * 1.9 + 3.0 * q + vec2(8.3, 2.8) - t));
  float f = fbm(p * 1.3 + 3.4 * w);

  vec3 teal = vec3(0.275, 0.639, 0.604);
  vec3 cyan = vec3(0.0, 0.83, 0.95);
  vec3 mint = vec3(0.61, 0.996, 0.85);
  vec3 col = mix(mint, cyan, smoothstep(0.3, 0.68, f));
  col = mix(col, teal, smoothstep(0.55, 0.95, length(w)));

  // Only a diagonal band of liquid streaming in from the top-right corner;
  // the rest of the page stays white, like paper.
  float corner = smoothstep(0.95, 0.05, distance(uv, vec2(0.93, 1.08)));
  float band = smoothstep(0.32, 0.0, abs((uv.x - 0.62) - (1.0 - uv.y) * 0.55 - 0.12 * sin(uv.y * 3.0 + t * 6.0)));
  float streak = smoothstep(0.5, 0.82, f + 0.28 * w.x);
  float a = clamp(pow(corner, 1.2) * (0.12 + 1.35 * streak) * (0.3 + 0.9 * band), 0.0, 0.96);
  gl_FragColor = vec4(mix(vec3(1.0), col, a), 1.0);
}`;

const VERT = `attribute vec2 a; void main(){ gl_Position = vec4(a, 0.0, 1.0); }`;

export function LiquidCanvas({ className }: { className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const gl = canvas.getContext("webgl", { antialias: false, premultipliedAlpha: false });
    if (!gl) {
      canvas.classList.add("liquid-fallback");
      return;
    }
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      canvas.classList.add("liquid-fallback");
      return;
    }
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, "a");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const uRes = gl.getUniformLocation(prog, "uRes");
    const uTime = gl.getUniformLocation(prog, "uTime");
    const uMouse = gl.getUniformLocation(prog, "uMouse");
    const uPush = gl.getUniformLocation(prog, "uPush");

    // Render at half resolution: the field is soft, and it keeps phones cool.
    const resize = () => {
      const s = Math.min(devicePixelRatio, 1.5) * 0.5;
      canvas.width = Math.max(1, Math.floor(canvas.clientWidth * s));
      canvas.height = Math.max(1, Math.floor(canvas.clientHeight * s));
      gl.viewport(0, 0, canvas.width, canvas.height);
    };
    resize();
    addEventListener("resize", resize);

    const mouse = { x: 0.8, y: 0.8, tx: 0.8, ty: 0.8, push: 0, tpush: 0 };
    const onMove = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      mouse.tx = (e.clientX - r.left) / r.width;
      mouse.ty = 1 - (e.clientY - r.top) / r.height;
      mouse.tpush = 1;
    };
    const onLeave = () => (mouse.tpush = 0);
    addEventListener("pointermove", onMove);
    document.addEventListener("pointerleave", onLeave);

    let raf = 0;
    const start = performance.now();
    const frame = (now: number) => {
      mouse.x += (mouse.tx - mouse.x) * 0.06;
      mouse.y += (mouse.ty - mouse.y) * 0.06;
      mouse.push += (mouse.tpush - mouse.push) * 0.04;
      mouse.tpush *= 0.985;
      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.uniform1f(uTime, (now - start) / 1000);
      gl.uniform2f(uMouse, mouse.x, mouse.y);
      gl.uniform1f(uPush, mouse.push);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      if (!reduced) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      removeEventListener("resize", resize);
      removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerleave", onLeave);
    };
  }, []);

  return <canvas ref={ref} className={`liquid ${className ?? ""}`} aria-hidden="true" />;
}
