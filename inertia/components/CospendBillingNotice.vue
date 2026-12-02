<script setup lang="ts">
import Message from 'primevue/message'
import { useI18n } from '~/composables/use_i18n'

defineProps<{ projectUrl: string }>()
const { t } = useI18n()
</script>

<template>
  <Message severity="info" class="mb-4" :closable="false">
    {{ t('invoices.cospend_notice') }}
    <a :href="projectUrl" class="underline">{{ t('invoices.cospend_open_project') }}</a>
  </Message>
</template>
