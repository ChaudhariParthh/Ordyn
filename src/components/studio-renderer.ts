import {
  BufferGeometry,
  Float32BufferAttribute,
  Mesh,
  OrthographicCamera,
  Scene,
  ShaderMaterial,
  Vector3,
  CatmullRomCurve3,
  WebGLRenderer,
  PlaneGeometry,
  DoubleSide,
} from "three";

// Opposite rails, in studio coordinates. Depth changes sign behind the screen.
// Matching parameters (not equal arc lengths) keep the folds at the same station.
const stations = [
  [326, 473, 55, 438, 468, 5],
  [390, 410, 92, 494, 438, 68],
  [490, 373, 122, 589, 454, 112],
  [590, 382, 125, 679, 461, 120],
  [712, 410, 97, 783, 422, 113],
  [775, 406, 65, 884, 376, 92],
  [829, 338, 47, 945, 320, 50],
  [899, 276, 57, 979, 251, 12],
  [964, 248, 60, 975, 212, -5],
  [976, 209, 66, 892, 290, -10],
  [922, 152, 78, 867, 212, 9],
  [854, 91, 66, 820, 117, 15],
  [766, 22, 48, 790, 84, -23],
  [682, 9, 30, 738, 112, -70],
  [559, 54, -18, 610, 72, -116],
  [461, 98, -32, 502, 101, -125],
  [412, 145, -39, 410, 180, -108],
  [385, 224, -40, 433, 229, -101],
  [392, 305, -22, 459, 267, -64],
  [446, 376, -12, 504, 309, -106],
  [503, 410, -102, 550, 359, -143],
  [483, 423, -86, 479, 419, -152],
  [326, 473, 55, 438, 468, 5],
];
function ribbon() {
  const rails = [0, 3].map(
    (k) =>
      new CatmullRomCurve3(
        stations.map((s) => new Vector3(s[k], 490 - s[k + 1], s[k + 2])),
        false,
        "catmullrom",
        0.45,
      ),
  );
  const points: number[] = [],
    centers: number[] = [],
    axes: number[] = [],
    uv: number[] = [],
    faces: number[] = [];
  const length = 420,
    width = 24;
  for (let i = 0; i <= length; i++) {
    const t = i / length,
      a = rails[0].getPoint(t),
      b = rails[1].getPoint(t);
    const axis = rails[0].getTangent(t).add(rails[1].getTangent(t)).normalize();
    const center = a.clone().lerp(b, 0.5);
    const normal = axis.clone().cross(b.clone().sub(a)).normalize();
    for (let j = 0; j <= width; j++) {
      const v = 0.5 - 0.5 * Math.cos((Math.PI * j) / width),
        u = 2 * v - 1;
      const p = a
        .clone()
        .lerp(b, v)
        .addScaledVector(normal, (1 - u * u) * 5 - 1.15 * Math.pow(u, 32));
      points.push(...p.toArray());
      centers.push(...center.toArray());
      axes.push(...axis.toArray());
      uv.push(t, v);
      const n = i * (width + 1) + j;
      if (i * j)
        faces.push(n - width - 2, n - width - 1, n, n, n - 1, n - width - 2);
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute("position", new Float32BufferAttribute(points, 3));
  geo.setAttribute("ribbonCenter", new Float32BufferAttribute(centers, 3));
  geo.setAttribute("ribbonAxis", new Float32BufferAttribute(axes, 3));
  geo.setAttribute("uv", new Float32BufferAttribute(uv, 2));
  geo.setIndex(faces);
  geo.computeVertexNormals();
  return geo;
}
const metal = `
varying vec3 N,P;
varying vec2 st;
uniform float time;
float softbox(float x,float width){return exp(-x*x/(width*width));}
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
void main(){
 
 vec3 v=normalize(vec3(680.,245.,1700.)-P);
 vec3 n=normalize(N);
 if(dot(n,v)<0.) n=-n;
 float edge=min(st.y,1.-st.y);
 float fresnel=.84+.16*pow(1.-max(0.,dot(n,v)),5.);
 vec3 r=reflect(-v,n);
 float grain=hash(floor(st*vec2(175.,950.)))-.5;
 float rough=.125+grain*.013;
 float turn=.13*sin(time*.47)+.08*cos(time*.31);
 float plane=dot(r,normalize(vec3(.87,.46+turn,.23)))+.06*sin(time*.6);
 float crossLight=dot(r,normalize(vec3(-.6,.78,.19+turn)));
 // Analytic studio environment, with softbox widths broadened by roughness.
 float strip=softbox(plane-.26,rough)+.8*softbox(plane+.82,rough*.85);
 float reflection=.06+.35*softbox(plane+.07,.56)+.55*softbox(crossLight+.6,.32);
 vec3 base=mix(vec3(.016,.010,.008),vec3(.32,.293,.28),reflection*reflection);
 vec3 light=vec3(1.,.965,.94)*(strip*1.9+1.7*softbox(crossLight-.45,rough*.58));
 vec3 amber=vec3(1.,.36,.095)*((.29+smoothstep(.1,.9,-n.y)*.7)*softbox(r.y+.74,.12)+.24*softbox(crossLight+.04,.07));
 vec3 radiance=(base+light+amber)*fresnel;
 radiance*=.39+.46*smoothstep(-120.,65.,P.z);
 radiance*=1.+grain*.09;
 float sweep=sin(st.x*53.+st.y*1.53+turn*2.4);
 radiance*=.32+.73*smoothstep(-1.,.95,sweep);
 radiance+=vec3(.99,.88,.8)*softbox(sweep-.53,.35)*.53;
 radiance+=vec3(.89,.255,.045)*softbox(st.y-.9,.11)*(.44+.42*sweep);
 radiance+=vec3(1.,.71,.43)*softbox(edge,.006)*1.6;
 radiance*=1.-.55*softbox(edge-.013,.006);
 vec3 color=1.-exp(-radiance*1.32);
 gl_FragColor=vec4(color,1.);
 #include <colorspace_fragment>
}`;
const studio = `
varying vec2 st;
uniform float time;
uniform float closing;
void main(){
 float x=st.x,y=st.y;
 float drift=sin(.39*time+4.*x)*.022;
 float wave=.078+.65*x*x+.09*x+drift;
 if(closing>.5)wave=2.8*(x-.485)*(x-.485)-.06+drift*2.;
 float d=y-wave;
 float focus=smoothstep(.0,.39,abs(x-.51));
 float halo=exp(-abs(d)*6.)*.68+exp(-abs(d)*34.)*.6+exp(-abs(d)*290.)*.96;
 if(closing<.5)halo*=smoothstep(.0,.42,x);
 vec3 rgb=mix(vec3(.98,.48,.16),vec3(1.,.87,.62),smoothstep(.35,1.6,halo));
 float alpha=closing>.5?halo*(.22+.64*focus):halo*(d>0.?.32:.57);
 rgb=mix(rgb,vec3(1.,.52,.29),.13);
 gl_FragColor=vec4(rgb*min(alpha,1.),min(alpha,1.));
}`;
export function mountStudio(canvas: HTMLCanvasElement, closing: boolean) {
  const renderer = new WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    powerPreference: "low-power",
  });
  const scene = new Scene(),
    camera = new OrthographicCamera(0, 1024, 490, 0, 1, 3000);
  camera.position.z = 1500;
  const uniforms = { time: { value: 0 }, closing: { value: closing ? 1 : 0 } };
  const glow = new Mesh(
    new PlaneGeometry(2, 2),
    new ShaderMaterial({
      uniforms,
      depthTest: false,
      depthWrite: false,
      vertexShader:
        "varying vec2 st;void main(){st=uv;gl_Position=vec4(position.xy,0.,1.);}",
      fragmentShader: studio,
    }),
  );
  glow.renderOrder = -1;
  glow.frustumCulled = false;
  scene.add(glow);
  if (!closing) {
    const mesh = new Mesh(
      ribbon(),
      new ShaderMaterial({
        side: DoubleSide,
        uniforms,
        vertexShader: `varying vec2 st; varying vec3 N,P;uniform float time;
 attribute vec3 ribbonCenter,ribbonAxis;
 vec3 twist(vec3 v,vec3 axis,float angle){
   return v*cos(angle)+cross(axis,v)*sin(angle)+axis*dot(axis,v)*(1.-cos(angle));
 }
 void main(){
 st=uv;
 float envelope=sin(st.x*3.14159);
 float wave=sin(time*.65-st.x*12.)+.32*sin(time*.37+st.x*21.);
 // A shallow travelling bow tapers to zero at both edges of the ribbon.
 float widthCoord=2.*st.y-1.;
 float swell=envelope*sin(9.*st.x-.48*time+.23*sin(.29*time));
 float angle=envelope*.052*wave+.008*swell;
 vec3 axis=normalize(ribbonAxis);
 P=ribbonCenter+twist(position-ribbonCenter,axis,angle);
 P+=twist(normal,axis,angle)*(.85*swell*(1.-widthCoord*widthCoord));
 N=normalMatrix*twist(normal,axis,angle+.012*swell*widthCoord);
 P.y+=envelope*(3.7*wave+.9*sin(time*.43+st.x*9.));
 P.x+=2.*envelope*sin(time*.49+st.x*19.);
 P.z+=2.1*envelope*sin(time*.57-st.x*13.);
 gl_Position=projectionMatrix*modelViewMatrix*vec4(P,1.);
 }`,
        fragmentShader: metal,
      }),
    );
    scene.add(mesh);
  }
  let ratio = Math.min(devicePixelRatio, closing ? 1 : 1.5);
  function resize() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    renderer.setSize(Math.max(1, w * ratio), Math.max(1, h * ratio), false);
  }
  resize();
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  return {
    draw(t: number) {
      uniforms.time.value = t;
      renderer.render(scene, camera);
    },
    reduce() {
      ratio = Math.min(0.52, 704 / Math.max(1, canvas.clientWidth));
      resize();
    },
    dispose() {
      observer.disconnect();
      for (const mesh of scene.children) {
        if (mesh instanceof Mesh) {
          mesh.geometry.dispose();
          mesh.material.dispose();
        }
      }
      renderer.dispose();
    },
  };
}
