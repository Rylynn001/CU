<script setup lang="ts">
import { useId } from 'vue'

const id = useId()
</script>

<template>
  <svg viewBox="0 0 420 150" fill="none" aria-hidden="true">
    <defs>
      <clipPath :id="id">
        <rect x="2" y="26" width="118" height="116" rx="8" />
        <rect x="130" y="4" width="160" height="132" rx="8" />
        <rect x="300" y="16" width="118" height="108" rx="8" />
      </clipPath>
      <linearGradient :id="id + '-sky'" x2="0" y2="1">
        <stop stop-color="var(--color-surface-base)" />
        <stop offset=".48" stop-color="var(--color-info)" stop-opacity=".68" />
        <stop offset=".7" stop-color="var(--color-text-soft)" />
        <stop offset="1" stop-color="var(--color-info)" />
      </linearGradient>
    </defs>
    <g :clip-path="'url(#' + id + ')'">
      <path :fill="'url(#' + id + '-sky)'" d="M0 0h420v150H0z" />
      <circle cx="221" cy="68" r="23" fill="var(--color-white)" />
      <path fill="var(--color-surface-base)" opacity=".32" d="M0 71l18-6 28 8 19-4 38 14 29-3 19-6 48 18 42-11 13 3 48-20 36 7 28-14 54 11v38H0z" />
      <path fill="var(--color-surface-base)" opacity=".7" d="M0 69l36 12 23-5 37 10 29-4 54 13 43 8 38-9 33-3 32-16 30 3 65-42v78H0z" />
      <path fill="var(--color-surface-base)" d="M0 72l40 23 25-4 67 21 29 7 44 14 51-18 25-5 40-19 18-3 18-12 26-4 37-18v96H0z" />
      <path stroke="var(--color-text-soft)" opacity=".7" d="M-4 132c64-48 109-8 178-6s151-69 255-44" />
      <path stroke="var(--color-white)" d="m156 53 5 2 5-4m-18 10 3 1 4-2m24-22 4 2 5-3" />
    </g>
  </svg>
</template>
