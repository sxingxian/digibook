// The hero's three.js book: closed at the top of the page, opening page by page as you scroll.
import { gsap } from 'gsap';
import {
  AmbientLight,
  BoxGeometry,
  CanvasTexture,
  DirectionalLight,
  DoubleSide,
  Group,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  PointLight,
  Scene,
  SRGBColorSpace,
  WebGLRenderer,
} from 'three';

export function mountBook(canvas: HTMLCanvasElement, reduce: boolean) {
  let renderer: WebGLRenderer;
  try {
    renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
  } catch {
    return; // No WebGL: the glow and the headline carry the hero on their own.
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const scene = new Scene();
  const cam = new PerspectiveCamera(30, 1, 0.1, 100);
  cam.position.set(0, 0.6, 11);
  // Intensities are for three's physical lighting (r155+); they match the mockup's look.
  scene.add(new AmbientLight(0x9aa0c0, 2.2));
  const keyL = new DirectionalLight(0xffffff, 3.1);
  keyL.position.set(4, 6, 7);
  scene.add(keyL);
  const rim = new PointLight(0xc9d2ff, 9, 30, 0);
  rim.position.set(-5, 3, -4);
  scene.add(rim);

  const W = 2.4;
  const H = 3.4;
  const tex = (draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, w: number, h: number) => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    draw(c.getContext('2d')!, w, h);
    const t = new CanvasTexture(c);
    t.colorSpace = SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  };
  const drawCover = (g: CanvasRenderingContext2D, w: number, h: number) => {
    g.fillStyle = '#1d2236';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(201,210,255,.35)';
    g.lineWidth = 2;
    g.strokeRect(28, 28, w - 56, h - 56);
    g.fillStyle = '#ECEBF2';
    g.font = '84px "Newsreader Variable", Georgia, serif';
    g.fillText('digibook', 56, h - 150);
    g.fillStyle = '#9499AB';
    g.font = '22px "Geist Variable", system-ui, sans-serif';
    g.fillText('Your library, everywhere', 58, h - 104);
  };
  const coverTex = tex(drawCover, 512, 725);
  const pageTex = tex(
    (g, w, h) => {
      g.fillStyle = '#F6F4EE';
      g.fillRect(0, 0, w, h);
      g.fillStyle = '#c9c6bd';
      for (let y = 80, i = 0; y < h - 60; y += 22, i++) {
        const len = i % 7 === 6 ? 0.45 : 0.82 + ((i * 37) % 10) / 100;
        g.fillRect(48, y, (w - 96) * Math.min(len, 1), 6);
      }
    },
    512,
    725,
  );

  const coverMat = new MeshStandardMaterial({ color: 0x262c42, roughness: 0.5, metalness: 0.2 });
  const frontMats = [
    coverMat,
    coverMat,
    coverMat,
    coverMat,
    new MeshStandardMaterial({ map: coverTex, roughness: 0.5 }),
    coverMat,
  ];
  const pageMat = new MeshStandardMaterial({ color: 0xf3f1ea, roughness: 0.95 });
  const leafMat = new MeshStandardMaterial({ map: pageTex, roughness: 0.95, side: DoubleSide });

  const book = new Group();
  scene.add(book);
  const back = new Mesh(new BoxGeometry(W, H, 0.06), coverMat);
  back.position.set(W / 2, 0, -0.25);
  book.add(back);
  const block = new Mesh(new BoxGeometry(W - 0.1, H - 0.1, 0.42), pageMat);
  block.position.set(W / 2 - 0.02, 0, -0.01);
  book.add(block);
  book.add(new Mesh(new BoxGeometry(0.08, H, 0.56), coverMat));
  const ribbon = new Mesh(
    new BoxGeometry(0.14, H + 0.9, 0.01),
    new MeshStandardMaterial({ color: 0xff5533, roughness: 0.4 }),
  );
  ribbon.position.set(1.55, -0.45, 0.205);
  book.add(ribbon);

  const leaves: Group[] = [];
  for (let i = 0; i < 7; i++) {
    const g = new Group();
    g.position.set(0, 0, 0.2);
    const m = new Mesh(new PlaneGeometry(W - 0.12, H - 0.12), leafMat);
    m.position.x = (W - 0.12) / 2;
    g.add(m);
    book.add(g);
    leaves.push(g);
  }
  const hinge = new Group();
  hinge.position.set(0, 0, 0.25);
  book.add(hinge);
  const front = new Mesh(new BoxGeometry(W, H, 0.06), frontMats);
  front.position.x = W / 2;
  hinge.add(front);

  const state = { t: reduce ? 0.6 : 0 };
  let wide = false;
  const size = () => {
    const r = canvas.getBoundingClientRect();
    renderer.setSize(r.width, r.height, false);
    cam.aspect = r.width / Math.max(r.height, 1);
    cam.updateProjectionMatrix();
    wide = r.width > 900;
    scene.position.x = wide ? 3 : 0;
    scene.position.y = wide ? 0.3 : 0;
  };
  const ease = (x: number) => 1 - Math.pow(1 - x, 3);
  const render = (time: number) => {
    const t = state.t;
    hinge.rotation.y = -Math.PI * 0.97 * ease(Math.min(t * 1.4, 1));
    leaves.forEach((l, i) => {
      const k = Math.max(0, Math.min(1, t * 1.6 - i * 0.09));
      l.rotation.y = -Math.PI * (0.92 - i * 0.03) * ease(k);
    });
    const e = ease(Math.min(t * 1.4, 1));
    book.position.x = (-W / 2) * (1 - e) + (wide ? 0.9 * e : 0);
    book.scale.setScalar((wide ? 0.86 : 1) * (1 - 0.32 * e));
    book.rotation.y = -0.55 + t * 0.55;
    book.rotation.x = 0.18 - t * 0.12;
    book.position.y = reduce ? 0 : Math.sin(time / 1400) * 0.06;
    renderer.render(scene, cam);
  };
  new ResizeObserver(() => {
    size();
    render(0);
  }).observe(canvas);
  size();

  // The cover is drawn before the web fonts finish loading; redraw it once they have.
  void document.fonts?.ready.then(() => {
    drawCover((coverTex.image as HTMLCanvasElement).getContext('2d')!, 512, 725);
    coverTex.needsUpdate = true;
    if (reduce) render(0);
  });
  if (reduce) {
    render(0);
    return;
  }
  gsap.to(state, {
    t: 1,
    ease: 'none',
    scrollTrigger: { trigger: '.hero', start: 'top top', end: 'bottom top', scrub: 0.6 },
  });
  let visible = true;
  new IntersectionObserver((es) => (visible = es[0]!.isIntersecting)).observe(canvas);
  const loop = (time: number) => {
    if (visible && !document.hidden) render(time);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
