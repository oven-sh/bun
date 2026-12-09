#version 300 es
precision highp float;
#define STEPS 32
#define SQUARE(x) ((x) * (x))
#ifdef SOFT
const float EDGE = 0.02;
#else
const float EDGE = 0.001;
#endif

struct Light { vec3 place; vec3 colour; float power; };
uniform Light lights[2];
uniform sampler2D ground;
uniform mat4 view;
layout(std140) uniform Frame { vec2 size; float time; } frame;
in vec2 uv;
flat in int kind;
out vec4 colour;

float ball(in vec3 p, float r) { return length(p) - r; }

float scene(vec3 p, out int what) {
  float a = ball(p - vec3(sin(frame.time), 0., 0.), .5), b = p.y + 1.0;
  what = a < b ? 1 : 2;
  return min(a, b);
}

void main() {
  vec3 from = (view * vec4(0.0, 0.0, -3.0, 1.0)).xyz, way = normalize(vec3(uv * 2.0 - 1.0, 1.5));
  float t = 0.0;
  int what = 0;
  for (int i = 0; i < STEPS; i++) {
    float d = scene(from + way * t, what);
    if (d < EDGE) break;
    else if (t > 20.0) discard;
    t += d;
  }
  vec3 sum = vec3(0);
  for (int i = 0; i < lights.length(); ++i) sum += lights[i].colour * lights[i].power / SQUARE(distance(lights[i].place, from + way * t));
  switch (what) {
    case 1: sum.rg *= mat2(1, 0, 0, 1) * vec2(0.9, 0.4); break;
    default: sum *= texture(ground, fract(uv * 4.0)).bgr;
  }
  colour = vec4(pow(clamp(sum, 0.0, 1.0), vec3(1.0 / 2.2)), (kind & 1) == 0 ? 1.0 : 0.5);
}
