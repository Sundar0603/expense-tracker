<script setup lang="ts">
import { computed } from 'vue'
import { useRouter, type RouteLocationRaw } from 'vue-router'
import Icon, { type IconName } from './Icon.vue'
import AnimatedNumber from './AnimatedNumber.vue'

/**
 * A headline number: icon, label, the value counting up, one short line under it and, when given,
 * a meter. Longer explanations go in the info slot, shown on hover so the tile stays clean.
 */
const props = defineProps<{
  label: string
  icon: IconName
  tone?: 'blue' | 'violet' | 'amber' | 'green' | 'rose' | 'cyan'
  value: number | null
  format?: (n: number) => string
  /** Small text after the value, e.g. "/day". */
  suffix?: string
  valueClass?: string
  /** 0–100; draws a meter at the bottom. */
  progress?: number
  progressLabel?: string
  /** Any colour, in place of tone (e.g. a category's own). */
  color?: string
  /** Clicking the tile opens this. */
  to?: RouteLocationRaw
  /** Shown on hover when the tile is a link, e.g. "See transactions". */
  toLabel?: string
}>()
const router = useRouter()
function open(e: MouseEvent): void {
  // Clicks on links, buttons and the info popover inside the tile do their own thing.
  if (!props.to || (e.target as HTMLElement).closest('a, button, .info')) return
  void router.push(props.to)
}

const tones = { blue: '#5b7cff', violet: '#a274ff', amber: '#f5a524', green: '#3ccf7e', rose: '#ff6369', cyan: '#22c3e6' }
const color = computed(() => props.color ?? tones[props.tone ?? 'blue'])
</script>

<template>
  <div class="card stat lift" :class="{ link: to }" :style="{ '--tone': color }" :role="to ? 'link' : undefined" @click="open">
    <div class="glow" aria-hidden="true" />
    <div class="head">
      <span class="icon"><Icon :name="icon" :size="16" /></span>
      <span class="label">{{ label }}</span>
      <span v-if="$slots.info" class="info" tabindex="0" aria-label="More about this">
        <Icon name="info" :size="15" />
        <span class="popover" role="tooltip"><slot name="info" /></span>
      </span>
    </div>
    <div class="value money" :class="valueClass">
      <template v-if="value !== null">
        <AnimatedNumber :value="value" v-bind="format ? { format } : {}" />
      </template>
      <template v-else>—</template>
      <span v-if="suffix" class="suffix">{{ suffix }}</span>
    </div>
    <div v-if="$slots.default" class="meta"><slot /></div>
    <div v-if="progress !== undefined" class="meter-wrap">
      <div class="meter"><span :style="{ width: `${Math.max(0, Math.min(100, progress))}%` }" /></div>
    </div>
    <!-- The meter's caption and the link hint share one line: on hover the hint takes the caption's place, so they never overlap. -->
    <div v-if="progressLabel || to" class="foot" :class="{ solo: progress === undefined }">
      <div v-if="progressLabel && progress !== undefined" class="meter-label">{{ progressLabel }}</div>
      <div v-if="to" class="go"><span>{{ toLabel ?? 'Open' }}</span><Icon name="right" :size="14" :stroke="2.4" /></div>
    </div>
  </div>
</template>

<style scoped>
.stat { display: flex; flex-direction: column; gap: 10px; min-height: 150px; overflow: visible; }
.glow {
  position: absolute; inset: 0; border-radius: inherit; pointer-events: none; overflow: hidden;
  background: radial-gradient(240px 120px at 100% 0%, color-mix(in srgb, var(--tone) 16%, transparent), transparent 70%);
  opacity: 0.8; transition: opacity 0.3s;
}
.stat:hover .glow { opacity: 1; }
.head { display: flex; align-items: center; gap: 9px; }
.icon {
  width: 30px; height: 30px; border-radius: 9px; display: grid; place-items: center; flex-shrink: 0;
  color: var(--tone); background: color-mix(in srgb, var(--tone) 15%, transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--tone) 22%, transparent);
  transition: transform 0.35s var(--spring);
}
.stat:hover .icon { transform: rotate(-6deg) scale(1.08); }
.label { color: var(--fg-muted); font-size: 12.5px; font-weight: 560; flex: 1; min-width: 0; line-height: 1.3; }
/* The popover spans the card, so it never runs off the page edge whichever column the card is in. */
.head { position: static; }
.info { color: var(--fg-faint); display: grid; cursor: help; border-radius: 50%; transition: color 0.15s; align-self: flex-start; margin-top: 7px; }
.info:hover, .info:focus-visible { color: var(--fg); }
.popover {
  position: absolute; top: 58px; left: 10px; right: 10px; z-index: 20;
  padding: 12px 14px; border-radius: 12px; font-size: 12.5px; line-height: 1.5; color: var(--fg); cursor: default;
  background: color-mix(in srgb, var(--bg-elev-2) 94%, transparent); backdrop-filter: blur(16px);
  border: 1px solid var(--border-strong); box-shadow: var(--shadow-lg);
  opacity: 0; visibility: hidden; transform: translateY(-4px) scale(0.98); transform-origin: top center;
  transition: opacity 0.18s, transform 0.22s var(--ease), visibility 0.18s;
}
.info:hover .popover, .info:focus-within .popover { opacity: 1; visibility: visible; transform: none; }
.value { position: relative; font-size: 28px; font-weight: 700; letter-spacing: -0.035em; line-height: 1.1; white-space: nowrap; }
.suffix { font-family: var(--font); font-size: 14px; font-weight: 500; color: var(--fg-muted); margin-left: 4px; letter-spacing: 0; }
.meta { position: relative; display: flex; align-items: center; flex-wrap: wrap; gap: 6px 8px; font-size: 12px; color: var(--fg-muted); }
.meter-wrap { margin-top: auto; position: relative; }
.meter { height: 6px; border-radius: 999px; background: color-mix(in srgb, var(--fg) 8%, transparent); overflow: hidden; }
.meter > span {
  display: block; height: 100%; border-radius: inherit; transform-origin: left;
  background: linear-gradient(90deg, color-mix(in srgb, var(--tone) 55%, transparent), var(--tone));
  box-shadow: 0 0 10px color-mix(in srgb, var(--tone) 60%, transparent);
  animation: grow-x 1s var(--ease) 0.2s backwards; transition: width 0.6s var(--ease);
}
.foot { position: relative; display: grid; margin-top: -4px; min-height: 16px; }
.foot.solo { margin-top: auto; }
.foot > * { grid-area: 1 / 1; align-self: center; }
.meter-label { font-size: 11.5px; color: var(--fg-muted); transition: opacity 0.2s, transform 0.3s var(--ease); }
.stat.link:hover .meter-label { opacity: 0; transform: translateX(6px); }
.stat.link { cursor: pointer; }
.stat.link:hover { border-color: color-mix(in srgb, var(--tone) 45%, var(--border)); }
/* "See transactions →" slides in at the bottom on hover. */
.go {
  justify-self: start; display: flex; align-items: center; gap: 3px; white-space: nowrap; pointer-events: none;
  font-size: 11.5px; font-weight: 600; color: var(--tone);
  opacity: 0; transform: translateX(-6px); transition: opacity 0.2s, transform 0.3s var(--ease);
}
.stat.link:hover .go { opacity: 1; transform: none; }
</style>
