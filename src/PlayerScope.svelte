<script lang="ts">
  import type { ClientSnapshot } from '@kem/client-api';
  import { untrack, type Component } from 'svelte';
  import { setPlayerScope, type PlayerViewScope } from './player-store.ts';

  let { scope, view: View, snapshot }: {
    scope: PlayerViewScope;
    view: Component<{ snapshot: ClientSnapshot | null }>;
    snapshot: ClientSnapshot | null;
  } = $props();

  // The host creates a new wrapper when it mounts a new activation's view.
  setPlayerScope(untrack(() => scope));
</script>

<View {snapshot} />
