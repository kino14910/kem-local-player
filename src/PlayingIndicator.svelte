<script lang="ts">
  let { playing = true }: { playing?: boolean } = $props();
</script>

<span class={['indicator', { playing }]} aria-hidden="true">
  <span></span>
  <span></span>
  <span></span>
</span>

<style>
  .indicator {
    display: inline-flex;
    align-items: flex-end;
    gap: 2px;
    height: 14px;
  }

  .indicator span {
    width: 2px;
    height: 8px;
    border-radius: 1px;
    background: var(--color-primary-500, #4f6ef7);
  }

  .indicator.playing span {
    animation: equalize 0.8s ease-in-out infinite alternate;
  }

  .indicator.playing span:nth-child(2) {
    animation-delay: 0.2s;
    animation-duration: 1s;
  }

  .indicator.playing span:nth-child(3) {
    animation-delay: 0.4s;
    animation-duration: 0.7s;
  }

  @keyframes equalize {
    from {
      height: 4px;
    }
    to {
      height: 14px;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .indicator.playing span {
      animation: none;
      height: 8px;
    }
  }
</style>
