<script lang="ts">
export interface Row {
  id: number
  name: string
  stock?: number
  tags: string[]
}
export default { name: 'StockPanel', inheritAttrs: false }
</script>

<script setup lang="ts" generic="T extends Row">
import { computed, nextTick, onMounted, provide, reactive, ref, shallowRef, toRefs, useSlots, useTemplateRef, watch, watchEffect } from 'vue'
import type { Component, PropType } from 'vue'
import Badge from './component.vue'
import * as format from './format.mjs'

const props = withDefaults(defineProps<{ rows: T[]; title?: string; size?: 'small' | 'large'; cell?: Component; limit?: number }>(), {
  title: 'Stock',
  size: 'large',
  limit: 10,
})
const emit = defineEmits<{ (e: 'pick', row: T): void; (e: 'sort', key: keyof T, down: boolean): void }>()
const query = defineModel<string>('query', { default: '' })
const slots = defineSlots<{ default(props: { row: T; index: number }): unknown; empty(): unknown }>()
const { rows, limit } = toRefs(props)

enum Order {
  Up,
  Down,
}

const order = ref<Order>(Order.Up)
const key = shallowRef<keyof T>('name')
const state = reactive({ open: new Set<number>(), note: '', colour: 'teal', busy: false })
const field = useTemplateRef<HTMLInputElement>('field')
const shown = computed(() => rows.value.filter((row) => row.name.includes(query.value)).slice(0, limit.value))
const total = computed({ get: () => shown.value.reduce((sum, row) => sum + (row.stock ?? 0), 0), set: () => {} })
const vFocus = { mounted: (el: HTMLElement) => el.focus() }

watch([key, order], ([now, way]) => emit('sort', now, way === Order.Down), { flush: 'post' })
watchEffect(() => (document.title = `${props.title} (${total.value})`))
provide('panel', state)
onMounted(async () => {
  await nextTick()
  field.value?.select()
})

function toggle(row: T) {
  state.open.has(row.id) ? state.open.delete(row.id) : state.open.add(row.id)
}
defineExpose({ toggle })
</script>

<template>
  <section v-bind="$attrs" :class="['panel', size, { busy: state.busy }]" :style="{ '--rows': shown.length }">
    <h2 v-once>{{ title }}</h2>
    <form @submit.prevent="state.busy = true" @keydown.esc.stop="query = ''">
      <input ref="field" v-model.trim="query" v-focus type="search" />
      <select v-model="key">
        <option v-for="name in ['name', 'stock']" :key="name" :value="name">{{ name }}</option>
      </select>
      <label><input v-model="order" type="radio" :value="Order.Down" /> down</label>
      <textarea v-model.lazy="state.note" :disabled="!rows.length"></textarea>
    </form>
    <TransitionGroup v-if="shown.length" name="list" tag="ul">
      <li v-for="(row, index) in shown" :key="row.id" v-memo="[row, state.open.has(row.id)]" @click="toggle(row)">
        <slot :row="row" :index="index">
          <component :is="cell ?? 'span'" v-bind="{ row }" v-on="{ dblclick: () => emit('pick', row) }">{{ row.name }}</component>
        </slot>
        <Badge v-for="tag of row.tags" :key="tag" v-model:query="query" :[`data-${tag}`]="true" #default="{ text }">{{ text || tag }}</Badge>
        <em v-show="state.open.has(row.id)" v-text="format.plural(row.stock ?? 0, 'piece')" />
      </li>
    </TransitionGroup>
    <slot v-else-if="slots.empty" name="empty" />
    <p v-else v-html="'Nothing &amp; nobody'"></p>
    <Teleport to="body" :disabled="size === 'small'">
      <Transition name="fade" mode="out-in"><div v-if="state.busy" class="veil" @click.self="state.busy = false" /></Transition>
    </Teleport>
    <Suspense>
      <template #default><KeepAlive :max="3"><Badge /></KeepAlive></template>
      <template #fallback>&hellip;</template>
    </Suspense>
    <svg viewBox="0 0 10 10"><rect :width="total % 10" height="2" /></svg>
    <img src="./image.svg" srcset="./image.svg 1x, ./drawing.svg 2x" alt="" />
    <pre v-pre>{{ as it is }}</pre>
  </section>
</template>

<style scoped>
.panel {
  color: v-bind('state.colour');
  animation: appear 0.2s ease-out;
}
.panel :deep(li) > em,
:slotted(span):hover,
:global(.veil) {
  opacity: 0.8;
}
@keyframes appear {
  from { transform: translateY(4px); }
}
@media (max-width: 600px) {
  .panel.small::after { content: ''; }
}
</style>

<style module="look">
.list { margin: 0 auto; }
</style>
