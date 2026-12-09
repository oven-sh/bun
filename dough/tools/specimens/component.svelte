<script context="module">
	const FAMILIES = ['legume', 'brassica', 'allium'];
</script>

<script>
	import { createEventDispatcher, onMount } from 'svelte';
	import { flip } from 'svelte/animate';
	import { writable } from 'svelte/store';
	import { fade, fly } from 'svelte/transition';
	import Nested from './component.svelte';
	import { formatPrice, plural } from './format.mjs';

	export let seeds = [];
	export let title = 'Catalogue';
	export let notice = '';
	export let related = [];
	export let icon = null;
	export let load = async () => 0;

	const dispatch = createEventDispatcher();
	const basket = writable([]);
	let query = '';
	let families = [];
	let organic = false;
	let width = 0;
	let input;

	$: visible = seeds.filter((seed) => seed.name.toLowerCase().includes(query.toLowerCase()));
	$: total = $basket.reduce((sum, seed) => sum + seed.cents, 0);
	$: if (total > 5000) {
		dispatch('limit', total);
	}

	function borrow(seed) {
		$basket = [...$basket, seed];
		dispatch('borrow', { id: seed.id });
	}

	function tooltip(node, text) {
		node.title = text;
		return { update: (next) => (node.title = next) };
	}

	onMount(() => input.focus());
</script>

<svelte:head>
	<title>{title} ({visible.length})</title>
</svelte:head>
<svelte:window bind:innerWidth={width} on:keydown={(event) => event.key === 'Escape' && (query = '')} />

<section class="list {width < 600 ? 'narrow' : 'wide'}" class:empty={visible.length === 0} {...$$restProps}>
	<h1 use:tooltip={plural(seeds.length, 'seed')}>{title} &ndash; {formatPrice(total)}</h1>
	<!-- The notice comes from the editors and is trusted. -->
	{#if notice}
		<p transition:fade>{@html notice}</p>
	{/if}

	<form on:submit|preventDefault={() => dispatch('search', query)}>
		<input type="search" bind:value={query} bind:this={input} placeholder="Search" />
		<label><input type="checkbox" bind:checked={organic} /> organic</label>
		{#each FAMILIES as family}
			{@const count = seeds.filter((seed) => seed.family === family).length}
			<label style:opacity={count ? 1 : 0.5}>
				<input type="checkbox" bind:group={families} value={family} />
				{family} ({count})
			</label>
		{/each}
	</form>

	<ul>
		{#each visible as { id, name, stock, ...seed }, index (id)}
			<li animate:flip in:fly={{ y: 10, duration: 150 }} out:fade class:organic style="--index: {index}">
				{index + 1}. {name}
				{#if stock === 0}
					<em>sold out</em>
				{:else if stock < 5}
					<em>only {stock} left</em>
				{:else}
					<button disabled={!stock} on:click|once={() => borrow({ id, name, ...seed })} on:focus>Borrow</button>
				{/if}
			</li>
		{:else}
			<li><slot name="empty" {query}>Nothing matches “{query}”.</slot></li>
		{/each}
	</ul>

	{#await load()}
		<p>Counting&hellip;</p>
	{:then count}
		{#key count}<p in:fade>{plural(count, 'member')}</p>{/key}
	{:catch error}
		<p class="error">{error.message}</p>
	{/await}

	{#if related.length > 0}
		<Nested seeds={related} title="Related" {load} on:borrow>
			<span slot="empty" let:query={wanted}>No relative is called {wanted}.</span>
		</Nested>
	{/if}
	<svelte:component this={icon} size={16} />
	<slot />
</section>

<style>
	.list { display: grid; gap: 0.5rem; }
	.narrow h1,
	.empty > form {
		font-size: 1.25rem;
	}
	li.organic:hover,
	p :global(b) {
		color: #2f7d4f;
	}
	.error { color: #c0392b; }
</style>
