<script>
export const SORTS = ["name", "stock"];

export default {
  name: "SeedList",
  inheritAttrs: false,
};
</script>

<script setup>
import { computed, h, onMounted, reactive, ref, watch } from "vue";
import { formatPrice, plural } from "./format.mjs";

const props = defineProps({
  seeds: { type: Array, required: true },
  title: { type: String, default: "Catalogue" },
  notice: String,
});
const emit = defineEmits(["borrow", "update:query"]);

const query = ref("");
const input = ref(null);
const state = reactive({ sort: SORTS[0], organic: false, families: [], grams: 5, open: true });
const action = ref("click");

const Panel = (_, { slots }) => h("section", [h("h3", slots.title()), slots.default({ hint: "Take little." })]);
const vFocus = { mounted: (element) => element.focus() };

const visible = computed(() =>
  props.seeds
    .filter((seed) => seed.name.toLowerCase().includes(query.value.toLowerCase()))
    .filter((seed) => !state.organic || seed.organic)
    .sort((a, b) => (a[state.sort] > b[state.sort] ? 1 : -1)),
);

function borrow(seed) {
  emit("borrow", { id: seed.id, grams: state.grams });
}

watch(query, (value) => emit("update:query", value));
onMounted(() => input.value.select());
defineExpose({ reset: () => (query.value = "") });
</script>

<template>
  <div class="seed-list" :class="{ 'seed-list--empty': !visible.length, compact: seeds.length > 20 }" v-bind="$attrs">
    <!-- The notice comes from the editors and is trusted. -->
    <header>
      <component :is="notice ? 'h2' : 'h1'">{{ title }} &ndash; {{ plural(visible.length, "seed") }}</component>
      <p v-if="notice" class="notice" v-html="notice"></p>
      <slot name="actions" :count="visible.length">
        <button type="button" @click="state.open = !state.open">{{ state.open ? "Hide" : "Show" }}</button>
      </slot>
    </header>

    <form @submit.prevent @keyup.esc="query = ''">
      <input ref="input" v-model.trim="query" v-focus type="search" placeholder="Search" />
      <input v-model.number="state.grams" type="number" min="1" :max="50" />
      <label><input v-model="state.organic" type="checkbox" /> organic only</label>
      <select v-model="state.sort">
        <option v-for="key in SORTS" :key="key" :value="key">by {{ key }}</option>
      </select>
    </form>

    <transition name="fade" mode="out-in">
      <ul v-show="state.open">
        <li
          v-for="(seed, index) in visible"
          :key="seed.id"
          :class="['row', index % 2 ? 'odd' : 'even']"
          :style="{ opacity: seed.stock ? 1 : 0.5, '--index': index }"
        >
          <span v-text="seed.name"></span>
          <em v-if="seed.stock === 0">sold out</em>
          <em v-else-if="seed.stock < 5">only {{ seed.stock }} left</em>
          <span v-else>{{ formatPrice(seed.cents) }}</span>
          <template v-if="seed.details">
            <small v-for="(value, key) in seed.details" :key="key" :title="`${key}: ${value}`">{{ value }}</small>
          </template>
          <button :disabled="!seed.stock" v-on:click.stop="borrow(seed)" @[action].once="$emit('borrow', $event)">
            Borrow
          </button>
        </li>
      </ul>
    </transition>

    <Panel>
      <template #title>Good to know</template>
      <template v-slot:default="{ hint }">
        <p>{{ hint }} <i v-for="n in 3" :key="n">*</i></p>
      </template>
    </Panel>

    <footer v-once>
      <slot>Prices include tax.</slot>
      <code v-pre>{{ placeholder }}</code>
    </footer>
  </div>
</template>

<style scoped>
.seed-list {
  --gap: 0.5rem;
  display: grid;
  gap: var(--gap);
  opacity: v-bind("state.open ? 1 : 0.8");
}
.row.odd,
.notice :deep(b) {
  background: #f7f7f2;
}
.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.2s ease;
}
.fade-enter-from {
  opacity: 0;
}
</style>

<style>
@media print {
  .seed-list form { display: none; }
}
</style>
