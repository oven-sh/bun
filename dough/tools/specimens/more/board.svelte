<script lang="ts" module>
	export interface Card {
		id: number;
		title: string;
		owner?: { name: string; initials: string } | null;
		points: number;
		labels: readonly string[];
		due: Date | null;
	}

	export type Lane = 'open' | 'doing' | 'done';
	type Grouped<T> = { [lane in Lane]: T[] };

	const LANES = ['open', 'doing', 'done'] as const satisfies readonly Lane[];
	let made = 0;

	export function nextId(): number {
		return ++made;
	}
</script>

<script lang="ts" generics="T extends Card">
	import { getContext, onDestroy, tick, untrack, type Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';
	import { SvelteMap, SvelteSet } from 'svelte/reactivity';
	import { crossfade, slide } from 'svelte/transition';
	import { flip } from 'svelte/animate';
	import * as format from './format.mjs';
	import Board from './board.svelte';

	interface Props extends HTMLAttributes<HTMLElement> {
		cards: T[];
		heading?: string;
		level?: 1 | 2 | 3;
		chosen?: T | undefined;
		nested?: T[][];
		footer?: Snippet<[number]>;
		children?: Snippet;
		onmove?: (card: T, to: Lane) => void | Promise<void>;
	}

	let { cards, heading = 'Board', level = 2, chosen = $bindable(), nested = [], footer, children, onmove, ...rest }: Props = $props();

	class Filter {
		text = $state('');
		least = $state.raw<number>(0);
		#labels = new SvelteSet<string>();
		active = $derived(this.text !== '' || this.least > 0 || this.#labels.size > 0);

		toggle(label: string): void {
			if (!this.#labels.delete(label)) this.#labels.add(label);
		}

		lets = (card: Card): boolean =>
			card.title.toLowerCase().includes(this.text.trim().toLowerCase()) && card.points >= this.least && [...this.#labels].every((label) => card.labels.includes(label));

		get summary(): string {
			return `${this.text || '*'} / ${this.least}`;
		}
	}

	const filter = new Filter();
	const where = new SvelteMap<number, Lane>();
	const theme = getContext<{ dark: boolean } | undefined>('theme');
	const [send, receive] = crossfade({ duration: (d: number) => Math.sqrt(d * 200) });

	let history = $state<{ id: number; from: Lane }[]>([]);
	let options = $state({ compact: false, order: 'points' as keyof Card, note: '' });
	let dragged: T | null = $state(null);
	let field: HTMLInputElement | undefined = $state();
	let height = $state(0);
	let saving = $state<Promise<number>>(Promise.resolve(0));

	const lanes = $derived.by(() => {
		const all: Grouped<T> = { open: [], doing: [], done: [] };
		for (const card of cards) if (filter.lets(card)) all[where.get(card.id) ?? 'open'].push(card);
		for (const lane of LANES) all[lane].sort((a, b) => (a[options.order]! < b[options.order]! ? -1 : 1));
		return all;
	});
	let total = $derived(cards.reduce((sum, { points }) => sum + points, 0));
	let share = $derived(total === 0 ? 0 : Math.round((lanes.done.length / cards.length) * 100));

	$effect(() => {
		document.title = `${heading}: ${share}%`;
		const timer = setTimeout(() => untrack(() => (options.note = '')), 2_000);
		return () => clearTimeout(timer);
	});
	$effect.pre(() => {
		if (chosen && !cards.includes(chosen)) chosen = undefined;
	});
	$inspect(history.length).with((type, length) => type === 'update' && console.debug(length));

	async function move(card: T, to: Lane): Promise<void> {
		history.push({ id: card.id, from: where.get(card.id) ?? 'open' });
		where.set(card.id, to);
		try {
			await onmove?.(card, to);
		} catch (error: unknown) {
			options.note = error instanceof Error ? error.message : String(error);
			undo();
		} finally {
			await tick();
			field?.focus();
		}
	}

	function undo() {
		const last = history.pop();
		if (last) where.set(last.id, last.from);
		height += 0;
		dragged &&= null;
	}

	function outside<E extends HTMLElement>(node: E, close: () => void) {
		const look = (event: MouseEvent) => node.contains(event.target as Node) || close();
		document.addEventListener('click', look, true);
		return { destroy: () => document.removeEventListener('click', look, true) };
	}

	onDestroy(() => where.clear());
	export { undo };
</script>

{#snippet badge(text: string, tone: 'plain' | 'loud' = 'plain')}
	<button type="button" class={['badge', tone, { on: filter.active }]} onclick={() => filter.toggle(text)}>{text}</button>
{/snippet}

<svelte:document onkeydown={(event) => event.ctrlKey && event.key === 'z' && undo()} />
<svelte:body class:dragging={dragged !== null} />

<article {...rest} class="board" class:dark={theme?.dark} class:compact={options.compact} style:--rows={cards.length} bind:clientHeight={height}>
	<svelte:element this={`h${level}`} id="title-{level}">{heading} <small>{format.plural(total, 'point')}</small></svelte:element>
	<progress max="100" value={share} aria-label="done"></progress>

	<fieldset disabled={cards.length === 0}>
		<legend>Show</legend>
		<input bind:this={field} bind:value={filter.text} type="text" placeholder="Title" />
		<input bind:value={filter.least} type="range" min="0" max={13} step="1" />
		<select bind:value={options.order}>
			{#each ['points', 'title', 'due'] as key, i (key)}
				<option value={key} selected={i === 0}>{key}</option>
			{/each}
		</select>
		<label><input type="checkbox" bind:checked={options.compact} /> compact</label>
		<textarea rows="2" bind:value={options.note}></textarea>
	</fieldset>

	<div class="lanes">
		{#each LANES as lane}
			{@const here = lanes[lane]}
			<ul role="list" ondragover={(event) => event.preventDefault()} ondrop={() => dragged && move(dragged, lane)}>
				{#each here as card (card.id)}
					<li draggable="true" ondragstart={() => (dragged = card)} in:receive={{ key: card.id }} out:send={{ key: card.id }} animate:flip={{ duration: 150 }}>
						<a href="#card-{card.id}" onclick={() => (chosen = card)}>{card.title}</a>
						{#if card.owner}
							<abbr title={card.owner.name}>{card.owner.initials}</abbr>
						{:else if card.points > 8}
							{@render badge('large', 'loud')}
						{:else}
							<em>nobody</em>
						{/if}
						{#each card.labels as label}{@render badge(label)}{/each}
						<time datetime={card.due?.toISOString()}>{card.due ? card.due.toLocaleDateString() : '-'}</time>
					</li>
				{:else}
					<li class="none">Nothing is {lane}.</li>
				{/each}
			</ul>
		{/each}
	</div>

	{#key chosen?.id}
		{#if chosen}
			<aside transition:slide|global use:outside={() => (chosen = undefined)}>
				<table>
					<thead><tr><th scope="col">Field</th><th scope="col">Value</th></tr></thead>
					<tbody>
						{#each Object.entries(chosen) as [name, value]}
							<tr><td>{name}</td><td>{JSON.stringify(value)}</td></tr>
						{/each}
					</tbody>
				</table>
				<svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><circle cx="10" cy="10" r={Math.min(chosen.points, 9)} /><path d="M2 10h16" /></svg>
			</aside>
		{/if}
	{/key}

	{#await saving}
		<p>Saving&hellip;</p>
	{:then count}
		<p hidden={count === 0}>{count} saved</p>
	{:catch { message }}
		<p class="error" role="alert">{message}</p>
	{/await}

	<svelte:boundary onerror={(error) => console.error(error)}>
		{#each nested as more, i}
			<Board cards={more} heading="{heading} {i + 1}" level={3} bind:chosen --accent="teal">
				{#snippet footer(count)}<i>{count}</i>{/snippet}
				<img src="/lanes/{i}.png" alt="" loading="lazy" />
			</Board>
		{/each}
		{#snippet failed(error, reset)}<button onclick={reset}>{String(error)}</button>{/snippet}
	</svelte:boundary>

	{@render children?.()}
	{@render footer?.(cards.length)}
</article>

<style>
	.board {
		--gap: 0.75rem;
		display: grid;
		gap: var(--gap);
		color: var(--ink, #1b1b1f);

		&.dark {
			background: rgb(20 20 24 / 95%);
		}
		&.compact li {
			padding: 0.1em 0.3em;
		}
		> fieldset :is(input, select):focus-visible {
			outline: 2px solid var(--accent, royalblue);
		}
	}
	.lanes {
		display: flex;
	}
	ul > li + li,
	ul > li:not(.none):hover {
		border-top: 1px solid color-mix(in srgb, currentColor 20%, transparent);
	}
	li[draggable='true']::before {
		content: '\2261';
		animation: pulse 1.5s ease-in-out infinite alternate;
	}
	:global(body.dragging) .badge,
	aside :global(td:first-child) {
		opacity: 0.6;
	}
	.never ~ .used {
		display: none;
	}
	@keyframes pulse {
		from {
			opacity: 0.4;
		}
		to {
			opacity: 1;
		}
	}
	@media (max-width: 40rem) and (orientation: portrait) {
		.lanes {
			flex-direction: column;
		}
	}
	@supports (container-type: inline-size) {
		.error {
			font-weight: 700 !important;
		}
	}
</style>
