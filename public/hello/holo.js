/* Hologram card. No libraries, so it opens fast on mobile data.
   Picture format (photo or clip): left half = brightness, right half = shape
   (0 outside me, brighter = closer). A clip replaces the photo on its own when
   media/clips.json exists; tools/make_clip.py writes that file. */
const $ = (id) => document.getElementById(id);
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const body = document.body;

const CARD = JSON.parse($('card').textContent);
const ANSWERS = CARD.answers;

// how the figure is drawn. The defaults are the etched look (all outline, good for a diver in kit).
// colour = how much of the photo's own colour shows, halo = glow around the outline, solid = how much
// the figure hides the light behind it (so dark hair is not a hole), sparkle = the loose dots,
// scan = strength of the scan lines, line = their spacing in pixels, depth = how far the relief stands out,
// still = the figure holds still (no turning, slipping or passing bands); the light around it keeps moving
const STYLE = { colour: 0, halo: 0, solid: 0, sparkle: 1, scan: 1, line: 3.4, depth: 1, still: false, ...CARD.style };
const NATURAL = CARD.picture === 'natural';   // made by pack_natural: colour photo, soft outline kept in the green of the right half

const TINTS = CARD.tints;
let tint = 0;
try { tint = (+localStorage.getItem(`tint-${CARD.id}`) || 0) % TINTS.length; } catch {}
let rgb;
function paintTint() {
  document.documentElement.style.setProperty('--tint', TINTS[tint]);
  rgb = TINTS[tint].split(' ').map((v) => v / 255);
}
paintTint();
$('tint').onclick = () => {
  tint = (tint + 1) % TINTS.length; paintTint();
  try { localStorage.setItem(`tint-${CARD.id}`, tint); } catch {}
};

/* ---------- drawing ---------- */
const canvas = $('holo');
const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: 'low-power' });

const CAMERA = `
uniform vec4 uFrame;   // centre x, foot y, height (clip units), aspect
uniform float uYaw;
vec4 place(vec3 p){    // figure space: feet at 0, head at 1
  float c=cos(uYaw), s=sin(uYaw);
  p = vec3(c*p.x+s*p.z, p.y, -s*p.x+c*p.z);
  float d = 3.2/(3.2-p.z);
  float y = p.y*d - p.z*.17*d;
  return vec4(uFrame.x + p.x*d*uFrame.z/uFrame.w, uFrame.y + y*uFrame.z, 0., 1.);
}`;
const HEAD = `#version 300 es
precision highp float;
`;
const TEX = `
uniform sampler2D uTex;
vec4 pic(vec2 u){ return texture(uTex, vec2(clamp(u.x,.004,.996)*.5, u.y)); }      // left half: the photo
vec4 form(vec2 u){ return texture(uTex, vec2(.5+clamp(u.x,.004,.996)*.5, u.y)); }  // right half: red = shape; natural pictures add green = how much of me is there, blue = halo
float lum(vec2 u){ return dot(pic(u).rgb, vec3(.299,.587,.114)); }
float shp(vec2 u){ return form(u).r; }`;

const programs = {
  // sharp, scan-lined picture stretched over the relief
  skin: [HEAD + CAMERA + TEX + `
    in vec2 aUv; uniform float uRatio, uLift, uTall, uDepth; out vec2 vUv;
    void main(){ vUv=aUv; float z=shp(aUv);
      gl_Position=place(vec3((aUv.x-.5)*uRatio*uTall, uLift+(1.-aUv.y)*uTall, (z-.45)*.26*uDepth*uTall)); }`,
  HEAD + TEX + `
    in vec2 vUv; out vec4 o; uniform vec3 uTint; uniform float uTime,uReveal,uGlow,uLines,uSlip,uFade,uColour,uHalo,uSolid,uScan,uMove,uNat;
    void main(){
      vec2 u=vUv; float band=step(.985,sin(u.y*23.+uTime*7.)); u.x+=band*uSlip;
      vec4 fm=form(u); float s=fm.r, in_=mix(smoothstep(.08,.2,s), fm.g, uNat);
      float aura=uHalo*pow(fm.b,1.6)*(1.-in_);
      if(in_<.01 && aura<.004) discard;
      vec3 px=pic(u).rgb; float l=dot(px,vec3(.299,.587,.114));
      float rim=smoothstep(.0,.16,abs(shp(u+vec2(.012,0.))-shp(u-vec2(.012,0.))));
      float scan=mix(1., .80+.20*sin(u.y*uLines*6.2831-uTime*3.*uMove), uScan);
      float sweep=exp(-pow((fract(uTime*.11)*1.5-.25-u.y)*26.,2.))*.35*uMove;
      float h=1.-u.y, show=smoothstep(uReveal,uReveal-.04,h);
      float front=exp(-pow((h-uReveal+.02)*34.,2.))*step(uReveal,1.04);
      float v=(pow(l,.82)*1.34+rim*.34*l+.03)*scan+sweep*l+front*.8;
      float gate=show*uGlow*smoothstep(.0,uFade,h);
      v*=in_*gate;
      vec3 c=mix(uTint*.92, vec3(1.), smoothstep(.62,1.15,v)*.6)*v;
      // the photo's own colour at the same brightness, with a little of the light's colour cast over it
      vec3 real=clamp(px/max(l,.03),0.,2.5)*v*mix(vec3(1.),uTint*1.25,.12);
      real/=max(1.,max(real.r,max(real.g,real.b)));
      c=mix(c,real,uColour);
      float g=aura*gate*scan;
      o=vec4(c+uTint*g*.6, clamp(max(v*.85, in_*gate*uSolid)+g*.22,0.,1.)); }`],
  // loose points of light: they assemble me, then shimmer on the surface
  dots: [HEAD + CAMERA + TEX + `
    in vec2 aUv; in vec3 aRnd; uniform float uRatio,uLift,uTall,uTime,uReveal,uDot,uFade,uDepth,uSparkle; out float vA;
    void main(){ float z=shp(aUv), l=lum(aUv), h=1.-aUv.y;
      vec3 home=vec3((aUv.x-.5)*uRatio*uTall, uLift+h*uTall, (z-.45)*.26*uDepth*uTall+.012);
      float t=clamp((uReveal*1.25-h-aRnd.x*.22)*3.2,0.,1.); t=t*t*(3.-2.*t);
      vec3 from=vec3((aRnd.x-.5)*.5, .02+aRnd.y*.12, (aRnd.z-.5)*.5);
      float loose=step(.985,aRnd.y), up=fract(uTime*.16+aRnd.z);
      home+=loose*vec3((aRnd.x-.5)*.1*up, up*.16, .05*up);
      vec3 p=mix(from,home,t);
      float tw=.5+.5*sin(uTime*(1.+aRnd.z*2.6)+aRnd.x*40.);
      vA=step(.12,s_(z))*(l*.55+.06)*(.35+.65*tw)*mix(.9,1.,t)*mix(1.,(1.-up)*1.8,loose)*smoothstep(0.,uFade*.75,h+.02)*step(.001,t)*mix(uSparkle,1.,1.-t);
      gl_Position=place(p); gl_PointSize=uDot*(.65+.6*l)*mix(1.6,1.,t); }`.replace('s_(z)', 'z'),
  HEAD + `in float vA; out vec4 o; uniform vec3 uTint; uniform float uGlow;
    void main(){ float r=length(gl_PointCoord-.5); float a=smoothstep(.5,.1,r)*vA*uGlow; if(a<.004) discard;
      o=vec4(mix(uTint,vec3(1.),.35)*a, a*.5); }`],
  // projector disc on the floor
  disc: [HEAD + CAMERA + `in vec2 aUv; out vec2 vP; void main(){ vP=(aUv-.5)*2.; gl_Position=place(vec3(vP.x*.46,0.,vP.y*.46)); }`,
  HEAD + `in vec2 vP; out vec4 o; uniform vec3 uTint; uniform float uTime,uReveal,uGlow,uTalk;
    void main(){ float r=length(vP); if(r>1.) discard; float a=atan(vP.y,vP.x);
      float w=fwidth(r)*1.1+.004, ring=0.;
      for(int i=0;i<6;i++){ float R=.3+float(i)*.125; float pulse=uTalk*.6*sin(uTime*9.-float(i)*1.2);
        ring+=smoothstep(w*2.,0.,abs(r-R))*(.42+.4*max(pulse,0.)); }
      float ticks=smoothstep(.45,.5,abs(fract((a+uTime*.16)*7.64)-.5))*smoothstep(.03,.0,abs(r-.86));
      float core=exp(-r*r*9.)*.95+exp(-r*r*2.2)*.2;
      float v=(ring+ticks*.8+core)*smoothstep(1.,.9,r)*smoothstep(0.,.14,uReveal)*uGlow;
      o=vec4(mix(uTint,vec3(1.),core*.5)*v, v*.6); }`],
  // light cone from the disc
  beam: [HEAD + CAMERA + `in vec2 aUv; out vec2 vP; void main(){ float y=aUv.y*1.07-.07; vP=vec2(aUv.x,y); float w=mix(.30,.66,max(y,0.));
      vec4 a=place(vec3(0.,y*1.04,0.)); a.x+=(aUv.x-.5)*2.*w*uFrame.z/uFrame.w; gl_Position=a; }`,
  HEAD + `in vec2 vP; out vec4 o; uniform vec3 uTint; uniform float uTime,uReveal,uGlow,uBeam;
    void main(){ float x=abs(vP.x-.5)*2., y=max(vP.y,0.); float side=smoothstep(1.,.55,x)*(.55+.45*smoothstep(.5,.96,x));
      float streak=.82+.18*sin(vP.x*46.+sin(uTime*.6+vP.x*9.)*2.);
      float root=exp(-y*8.)*smoothstep(1.,.15,x)*.42;   // brightest where the light leaves the disc
      float foot=smoothstep(-.07,0.,vP.y);   // the sheet reaches a little below the disc's middle and fades out there, so it has no edge
      float v=(side*streak*pow(1.-y,1.25)*.47+root)*foot*uBeam*smoothstep(0.,.3,uReveal)*uGlow;
      o=vec4(mix(uTint,vec3(1.),root*.5)*v, v*.35); }`],
  // dust drifting up through the light
  dust: [HEAD + CAMERA + `in vec3 aRnd; uniform float uTime,uDot,uBubble; out float vA;
    void main(){ float t=fract(aRnd.y+uTime*(.018+.03*aRnd.z)*(1.+uBubble*1.8)); float a=aRnd.x*6.283+uTime*.12, r=(.12+.5*aRnd.z)*(.6+.6*t);
      vA=sin(t*3.1416)*(.25+.5*aRnd.z); gl_Position=place(vec3(cos(a)*r,t*1.08,sin(a)*r)); gl_PointSize=uDot*(.7+1.3*aRnd.x)*(1.+uBubble*(1.4+2.2*aRnd.y*aRnd.y)); }`,
  HEAD + `in float vA; out vec4 o; uniform vec3 uTint; uniform float uGlow,uReveal,uBubble;
    void main(){ float r=length(gl_PointCoord-.5), ball=smoothstep(.5,.42,r)*(smoothstep(.22,.44,r)+.9*smoothstep(.12,.02,length(gl_PointCoord-vec2(.36,.34))));
      float a=mix(smoothstep(.5,.0,r),ball,uBubble)*vA*uGlow*smoothstep(.1,.7,uReveal); o=vec4(uTint*a,a*.4); }`],
};

let prog = {}, vao = {}, tex, counts = {};
let source = null, ratio = 0.84;
// how I stand in the light: lift = gap above the disc, tall = my share of the beam,
// fade = share of the picture that dissolves at the bottom (small when the shoes should show)
let pose = CARD.pose;
const FULL = { lift: 0, tall: 0.97 };
const view = { yaw: 0, drag: 0, held: false, reveal: calm ? 1.1 : 0, talk: 0 };
const room = { on: false, locked: false, x: 0, y: 0, size: 1, dx: 0, dy: 0, base: null };

function build() {
  for (const [name, [v, f]] of Object.entries(programs)) {
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.error(name, gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) console.error(name, gl.getProgramInfoLog(p));
    const u = {};
    for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
      const n = gl.getActiveUniform(p, i).name; u[n] = gl.getUniformLocation(p, n);
    }
    prog[name] = { p, u };
  }
  const buffer = (name, attrs, index) => {
    const a = gl.createVertexArray(); gl.bindVertexArray(a);
    for (const [attr, size, data] of attrs) {
      const loc = gl.getAttribLocation(prog[name].p, attr);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      if (loc >= 0) { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0); }
    }
    if (index) { gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW); }
    vao[name] = a;
  };
  const grid = (nx, ny) => {
    const uv = new Float32Array((nx + 1) * (ny + 1) * 2), ix = new Uint32Array(nx * ny * 6);
    let k = 0;
    for (let y = 0; y <= ny; y++) for (let x = 0; x <= nx; x++) { uv[k++] = x / nx; uv[k++] = y / ny; }
    k = 0;
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
      const a = y * (nx + 1) + x, b = a + nx + 1; ix.set([a, b, a + 1, a + 1, b, b + 1], k); k += 6;
    }
    return [uv, ix];
  };
  const random = (n) => Float32Array.from({ length: n }, Math.random);
  const quad = new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]);
  const [uv, ix] = grid(72, 96);
  buffer('skin', [['aUv', 2, uv]], ix); counts.skin = ix.length;
  const nx = 120, ny = 150, dots = new Float32Array(nx * ny * 2);
  for (let y = 0, k = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    dots[k++] = (x + 0.5 + (Math.random() - 0.5) * 0.7) / nx; dots[k++] = (y + 0.5 + (Math.random() - 0.5) * 0.7) / ny;
  }
  counts.dots = nx * ny; counts.dust = 150;
  buffer('dots', [['aUv', 2, dots], ['aRnd', 3, random(nx * ny * 3)]]);
  buffer('dust', [['aRnd', 3, random(counts.dust * 3)]]);
  buffer('disc', [['aUv', 2, quad]]); buffer('beam', [['aUv', 2, quad]]);
  tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
  for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
}

/* ---------- layout: the figure fits between my name and the buttons ---------- */
const box = { x: 0, foot: 0, h: 100 };
const links = [...document.querySelectorAll('.links a')];
function layout() {
  const W = innerWidth, H = innerHeight;
  // as sharp as the screen, up to 3x on a phone; a big window stays at 2x as before
  const dpr = Math.min(devicePixelRatio || 1, Math.max(2, Math.min(3, Math.sqrt(2.8e6 / (W * H)))));
  canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
  const top = document.querySelector('header').getBoundingClientRect().bottom + 14;
  const footer = document.querySelector('footer').getBoundingClientRect().top;
  document.documentElement.style.setProperty('--foot', `${H - footer}px`);
  const talking = $('say').textContent ? $('say').offsetHeight + 10 : $('hear').hidden ? 0 : 54;
  const space = Math.max(84, footer - talking - top);
  body.classList.toggle('tight', space < 200);   // small phone with an answer open: the side icons step aside
  const wide = Math.min(W, 520);
  const reach = Math.max(1, pose.lift + pose.tall);
  const h = Math.min((space * 0.9) / reach, wide * 1.06, (wide * 0.9) / (Math.min(ratio, 0.9) * pose.tall));
  const foot = footer - talking - Math.max(h * 0.10, (space - h) * 0.4);
  Object.assign(box, { x: W / 2, foot, h });
  const gap = Math.min(W / 2 - 30, Math.max(h * 0.50, 128));
  const step = Math.min(62, h * 0.21);
  links.forEach((a, i) => {
    const row = i % 3, side = i < 3 ? -1 : 1;
    a.style.setProperty('--i', i);
    a.style.setProperty('--x', `${W / 2 + side * (gap - (row === 2 ? 4 : 0))}px`);
    a.style.setProperty('--y', `${foot - h * 0.02 - (2 - row) * step}px`);
  });
}

/* ---------- frame loop ---------- */
const start = performance.now();
let last = start, slip = 0;
function frame(now) {
  requestAnimationFrame(frame);
  if (document.hidden || !source) return;
  const t = (now - start) / 1000, dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (source.video && source.video.readyState >= 2) upload(source.video);
  view.reveal = Math.min(1.12, view.reveal + dt * 0.62);
  if (!view.held) view.drag *= Math.pow(0.12, dt);
  view.yaw = view.drag + (calm || STYLE.still ? 0 : Math.sin(t * 0.55) * 0.17);
  view.talk += ((speaking() ? 1 : 0) - view.talk) * Math.min(1, dt * 6);
  if (!calm && !STYLE.still && Math.random() < dt * 0.16) slip = 0.035; else slip *= Math.pow(0.002, dt);
  const glow = calm ? 1 : 0.965 + 0.035 * Math.sin(t * 13) * Math.sin(t * 2.3);

  const W = innerWidth, H = innerHeight;
  let { x, foot, h } = box;
  if (room.on) { h *= room.size; x = room.x + room.dx; foot = room.y + room.dy; }
  const aspect = W / H;
  const frameV = [(x / W) * 2 - 1, 1 - (foot / H) * 2, (h / H) * 2, aspect];
  const px = canvas.height / H;

  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
  const draw = (name, go) => {
    const { p, u } = prog[name];
    gl.useProgram(p); gl.bindVertexArray(vao[name]);
    const f = (k, v) => u[k] && gl.uniform1f(u[k], v);
    gl.uniform4fv(u.uFrame, frameV); f('uYaw', view.yaw);
    f('uTime', t); f('uReveal', view.reveal); f('uGlow', glow); f('uTalk', view.talk);
    f('uRatio', ratio); f('uTall', pose.tall); f('uFade', pose.fade ?? 0.16); f('uSlip', slip);
    f('uBeam', CARD.beam ?? 1);
    f('uColour', STYLE.colour); f('uHalo', STYLE.halo); f('uSolid', STYLE.solid); f('uSparkle', STYLE.sparkle); f('uScan', STYLE.scan); f('uDepth', STYLE.depth); f('uMove', STYLE.still ? 0 : 1); f('uNat', NATURAL ? 1 : 0);
    f('uLift', pose.lift + (pose.float && !calm ? Math.sin(t * 0.9) * 0.018 : 0)); f('uBubble', CARD.bubbles ? 1 : 0);
    f('uLines', Math.max(48, (h * pose.tall) / STYLE.line)); f('uDot', Math.max(1.5, ((h * pose.tall) / 150) * 1.05 * px));
    if (u.uTint) gl.uniform3fv(u.uTint, rgb);
    go();
  };
  draw('beam', () => gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4));
  draw('disc', () => gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4));
  draw('skin', () => gl.drawElements(gl.TRIANGLES, counts.skin, gl.UNSIGNED_INT, 0));
  draw('dots', () => gl.drawArrays(gl.POINTS, 0, counts.dots));
  draw('dust', () => gl.drawArrays(gl.POINTS, 0, CARD.bubbles ? 90 : counts.dust));
}
function upload(el) {
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, el);
}

/* ---------- me: photo first, clips when they exist ---------- */
let clips = {}, idle = null, live = null;
const speaking = () => !!typing || (live && !live.paused);
async function load() {
  // ?look=suit shows media/portrait-suit.webp, so two pictures can be compared on one card
  const look = (new URLSearchParams(location.search).get('look') || '').replace(/[^a-z0-9]/gi, '');
  if (look && CARD.looks?.[look]) pose = CARD.looks[look];   // a close-up stands differently from a full body
  const img = new Image(); img.src = `media/portrait${look ? '-' + look : ''}.webp`;
  const ready = img.decode().catch(() => {});
  try { const r = await fetch('media/clips.json'); if (r.ok) clips = await r.json(); } catch {}
  await ready;
  if (clips.idle) {
    idle = makeVideo(clips.idle, true);
    await new Promise((ok) => { idle.onloadeddata = ok; idle.onerror = () => { clips = {}; ok(); }; setTimeout(ok, 6000); });
  }
  if (clips.idle && idle.readyState >= 2) use(idle, clips.idle);
  else { ratio = img.naturalWidth / 2 / img.naturalHeight; source = {}; upload(img); }
  if (clips.greeting) $('hear').hidden = false;
  layout();
}
function makeVideo(clip, loop) {
  const v = document.createElement('video');
  Object.assign(v, { src: `media/${clip.file}`, muted: loop, loop, playsInline: true, preload: 'auto' });
  if (loop) v.play().catch(() => addEventListener('pointerdown', () => v.play(), { once: true }));
  return v;
}
function use(video, clip) { source = { video }; ratio = clip.ratio; pose = clip.full ? FULL : CARD.pose; layout(); }

/* a tap always stops me talking, straight away */
let typing = 0;
function hush() {
  clearInterval(typing); typing = 0; $('say').replaceChildren();
  if (live) { live.pause(); live = null; if (idle) use(idle, clips.idle); }
  for (const b of $('questions').children) b.setAttribute('aria-pressed', 'false');
  $('hear').textContent = 'Tap to hear me';
  layout();
}
function playClip(clip, done) {
  live = makeVideo(clip, false);
  const me = live;
  me.onplaying = () => live === me && use(me, clip);
  me.onended = () => { if (live === me) { hush(); done?.(); } };
  me.play().catch(hush);
}
function answer(item, btn) {
  const again = btn.getAttribute('aria-pressed') === 'true';
  hush(); if (again) return;
  btn.setAttribute('aria-pressed', 'true');
  const line = document.createElement('span'); $('say').append(line);
  line.textContent = item.a; $('say').style.minHeight = ''; layout();
  const full = $('say').offsetHeight; $('say').style.minHeight = `${full}px`;
  const finish = () => {
    clearInterval(typing); typing = 0; line.textContent = item.a;
    if (item.go) { const a = document.createElement('a'); a.href = item.go[1]; a.textContent = item.go[0]; a.style.cssText = 'display:block;margin-top:8px;text-decoration:underline'; $('say').append(a); layout(); }
    if (item.glow) glowSave();
  };
  if (clips[item.id]) playClip(clips[item.id]);
  if (calm) return finish();
  let n = 0; line.textContent = '';
  typing = setInterval(() => { n += 2; line.textContent = item.a.slice(0, n); if (n >= item.a.length) finish(); }, 34);
}
function glowSave() { const s = $('save'); s.classList.remove('point'); void s.offsetWidth; s.classList.add('point'); }
for (const item of ANSWERS) {
  const b = document.createElement('button');
  b.className = 'btn'; b.type = 'button'; b.textContent = item.q; b.setAttribute('aria-pressed', 'false');
  b.onclick = () => answer(item, b); $('questions').append(b);
}
$('say').onclick = (e) => { if (!e.target.closest('a')) hush(); };
$('ask').onclick = () => {
  const open = $('questions').hidden; hush();
  $('questions').hidden = !open; $('ask').setAttribute('aria-expanded', open);
  $('ask').textContent = open ? 'Hide' : 'Ask me'; layout();
};
$('hear').onclick = () => {
  if (live) return hush();
  hush(); $('hear').textContent = 'Stop';
  playClip(clips.greeting, glowSave);
  if (clips.greeting.point) setTimeout(() => live && glowSave(), clips.greeting.point * 1000);
};
document.addEventListener('visibilitychange', () => { if (document.hidden) live?.pause(); else { live?.play().catch(hush); idle?.play().catch(() => {}); } });

/* ---------- in your room ---------- */
let stream = null;
// "room": false in people/<who>.json takes the button off that card
if (CARD.room === false) $('place').remove();
else $('place').onclick = async () => {
  hush();
  if (!navigator.mediaDevices?.getUserMedia) return note('This browser cannot open the camera. Try Safari or Chrome.');
  // iPhones only allow the motion question straight after a tap, so ask first
  const motion = window.DeviceOrientationEvent?.requestPermission?.().catch(() => {});
  try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false }); }
  catch { return note('The camera is off. Allow it for this page and tap again. The picture never leaves your phone.'); }
  await motion;
  const v = $('room'); v.srcObject = stream; v.hidden = false; v.play().catch(() => {});
  Object.assign(room, { on: true, locked: false, size: 1, x: box.x, y: box.foot, dx: 0, dy: 0, base: null });
  $('sizer').value = 1; modes(true);
};
function modes(on) {
  body.classList.toggle('placing', on);
  document.querySelector('.main').hidden = on; document.querySelector('.placing.row').hidden = !on;
  $('size').hidden = !on; $('lock').textContent = 'Lock me here'; layout();
}
$('exit').onclick = () => {
  hush(); stream?.getTracks().forEach((t) => t.stop()); stream = null;
  $('room').srcObject = null; $('room').hidden = true; room.on = false; modes(false);
};
$('sizer').oninput = (e) => { room.size = +e.target.value; };
$('lock').onclick = () => {
  room.locked = !room.locked; room.base = null;
  if (!room.locked) { room.x += room.dx; room.y += room.dy; room.dx = room.dy = 0; }
  $('lock').textContent = room.locked ? 'Move me' : 'Lock me here'; $('size').hidden = room.locked;
};
// locked = when the phone turns, slide me the other way so I seem to stay put
addEventListener('deviceorientation', (e) => {
  if (!room.on || !room.locked || e.alpha == null) return;
  const now = { a: e.alpha, b: e.beta };
  room.base ??= now;
  const turn = ((now.a - room.base.a + 540) % 360) - 180;
  const pxPerDeg = innerHeight / 62;
  const ease = (from, to) => from + (to - from) * 0.35;
  room.dx = ease(room.dx, turn * pxPerDeg); room.dy = ease(room.dy, (now.b - room.base.b) * pxPerDeg);
});
function note(text) { hush(); $('say').textContent = text; layout(); }

/* ---------- touch: turn me on the card, move or pinch me in the room ---------- */
const fingers = new Map(); let pinch = 0;
canvas.onpointerdown = (e) => { canvas.setPointerCapture(e.pointerId); fingers.set(e.pointerId, [e.clientX, e.clientY]); view.held = true; pinch = 0; };
canvas.onpointermove = (e) => {
  const was = fingers.get(e.pointerId); if (!was) return;
  fingers.set(e.pointerId, [e.clientX, e.clientY]);
  const dx = e.clientX - was[0], dy = e.clientY - was[1];
  if (room.on && !room.locked) {
    if (fingers.size === 2) {
      const [a, b] = [...fingers.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (pinch) { room.size = Math.min(1.8, Math.max(0.35, room.size * (d / pinch))); $('sizer').value = room.size; }
      pinch = d;
    } else { room.x += dx; room.y += dy; }
  } else view.drag = Math.max(-0.5, Math.min(0.5, view.drag + dx * 0.006));
};
canvas.onpointerup = canvas.onpointercancel = (e) => { fingers.delete(e.pointerId); pinch = 0; view.held = fingers.size > 0; };

/* ---------- share ---------- */
const link = CARD.link;
// the QR is drawn square by square on a canvas: Samsung's dark mode repaints page colours and pictures
// (it turned the code grey on grey), but leaves shapes drawn on a canvas alone (tested on his phone 20 Dec)
if (CARD.qr) {
  const img = $('qr').querySelector('img'), m = CARD.qr, n = m.length, k = Math.ceil(990 / n), s = n * k;
  const c = document.createElement('canvas'), x = c.getContext('2d');
  c.width = c.height = s; x.fillStyle = '#fff'; x.fillRect(0, 0, s, s); x.fillStyle = '#000';
  m.forEach((row, y) => { for (let i = 0; i < n; i++) if (row[i] === '1') x.fillRect(i * k, y * k, k, k); });
  c.className = 'qrc'; c.setAttribute('role', 'img'); c.setAttribute('aria-label', img.alt); img.replaceWith(c);
}
const openQr = () => $('qr').showModal();
$('share').onclick = () => { hush(); openQr(); };
$('shut').onclick = () => $('qr').close();
$('qr').onclick = (e) => { if (e.target === $('qr')) $('qr').close(); };
$('send').onclick = async () => {
  try {
    if (navigator.share) await navigator.share({ title: CARD.name, url: link });
    else { await navigator.clipboard.writeText(link); $('send').textContent = 'Link copied'; }
  } catch {}
};
if (location.hash === '#qr') openQr();   // add this one to your own home screen

/* ---------- install: the card's ?app link puts it on its owner's home screen in one tap ---------- */
// a card hosted inside a bigger site (Osama's at osamadives.com/hello) uses that site's own worker
if ('serviceWorker' in navigator) navigator.serviceWorker.register(CARD.sw || 'sw.js').catch(() => {});
let offer = null;   // the browser's own install dialog, kept for the button
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); offer = e; });
const A = CARD.app || {};
const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
if (/[?&]app\b/.test(location.search) && !installed && A.button) {
  const d = $('add'), go = $('addgo'), no = $('addno'), note = $('addp');
  const apple = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const finished = () => { note.textContent = A.done; go.hidden = true; no.textContent = A.close; };
  d.dir = A.dir || 'ltr'; $('addh').textContent = A.title; note.textContent = A.line; go.textContent = A.button; no.textContent = A.later;
  go.onclick = async () => {
    // the browser may still be getting ready: wait a moment, inside the tap's time limit
    if (!offer && !apple) await new Promise((r) => { addEventListener('beforeinstallprompt', r, { once: true }); setTimeout(r, 2500); });
    if (offer) { offer.prompt(); const { outcome } = await offer.userChoice; offer = null; if (outcome === 'accepted') finished(); }
    else note.textContent = apple ? A.ios : A.menu;   // no one-tap install in this browser: say where it keeps it
  };
  no.onclick = () => d.close();
  addEventListener('appinstalled', finished);
  d.showModal();
}

addEventListener('resize', layout);
canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); location.reload(); });
if (gl) { build(); layout(); load().then(() => requestAnimationFrame(frame)); }
else { const i = new Image(); i.src = 'photo.jpg'; i.className = 'still'; i.alt = CARD.name; body.append(i); layout(); }
