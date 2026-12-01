<script setup lang="ts">
import { USERNAME_PATTERN } from '#shared/local_credentials'
import {
  providerIcon,
  providerLabel,
  type ExternalAuthProvider,
} from '~/composables/auth_providers'
import { Head, useForm, usePage } from '@inertiajs/vue3'
import GuestLayout from '~/layouts/GuestLayout.vue'
import Card from 'primevue/card'
import InputText from 'primevue/inputtext'
import Password from 'primevue/password'
import Button from 'primevue/button'
import Message from 'primevue/message'
import { computed } from 'vue'
import { useToast } from 'primevue/usetoast'
import { useI18n } from '~/composables/use_i18n'
import { useAppPath } from '~/composables/use_app_path'
import type { SharedProps } from '~/types'

const props = defineProps<{
  localEnabled?: boolean
  externalProviders?: Array<ExternalAuthProvider>
}>()

const { t } = useI18n()
const appPath = useAppPath()
const toast = useToast()
const page = usePage<SharedProps>()

const form = useForm({
  displayName: '',
  username: '',
  password: '',
  passwordConfirmation: '',
})

const displayNameInvalid = computed(
  () => !form.displayName.trim() || form.displayName.trim().length > 255
)
const usernameInvalid = computed(() => {
  if (form.username.length === 0) return false
  return !USERNAME_PATTERN.test(form.username.trim())
})
const passwordTooShort = computed(() => form.password.length > 0 && form.password.length < 8)
const confirmationTooShort = computed(
  () => form.passwordConfirmation.length > 0 && form.passwordConfirmation.length < 8
)
const passwordsMismatch = computed(
  () => form.passwordConfirmation.length > 0 && form.password !== form.passwordConfirmation
)
const flashInputErrorsBag = computed(
  () =>
    (((page.props.flash as any)?.inputErrorsBag ?? {}) as Record<string, string[] | undefined>) ||
    {}
)
const getFieldError = (field: string) =>
  form.errors[field as keyof typeof form.errors] || flashInputErrorsBag.value[field]?.[0]
const getFieldInvalid = (field: string) => !!getFieldError(field)
const firstErrorMessage = computed(
  () =>
    getFieldError('displayName') ||
    getFieldError('username') ||
    getFieldError('password') ||
    getFieldError('passwordConfirmation')
)
const submitDisabled = computed(
  () =>
    form.processing ||
    displayNameInvalid.value ||
    form.username.trim().length === 0 ||
    usernameInvalid.value ||
    form.password.length < 8 ||
    form.passwordConfirmation.length < 8 ||
    form.password !== form.passwordConfirmation
)
function providerHref(provider: ExternalAuthProvider): string {
  return appPath(`/auth/${provider}/redirect?intent=bootstrap`)
}

function submit() {
  if (submitDisabled.value) return

  form.post(appPath('/setup/bootstrap'), {
    onError: (errors) => {
      const firstError =
        errors.displayName ||
        errors.username ||
        errors.password ||
        errors.passwordConfirmation ||
        t('auth.bootstrap_invalid')

      toast.add({
        severity: 'error',
        summary: firstError,
        life: 4500,
      })
    },
    onFinish: () => form.reset('password', 'passwordConfirmation'),
  })
}
</script>

<template>
  <GuestLayout>
    <Head :title="t('auth.bootstrap_title')" />

    <Card>
      <template #title>
        <h2 class="text-xl font-semibold text-zinc-100">{{ t('auth.bootstrap_heading') }}</h2>
      </template>
      <template #content>
        <p class="mb-5 text-sm text-zinc-400">{{ t('auth.bootstrap_intro') }}</p>

        <form @submit.prevent="submit" class="space-y-5">
          <Message v-if="firstErrorMessage" severity="error" :closable="false">
            {{ firstErrorMessage }}
          </Message>

          <template v-if="props.localEnabled !== false">
            <div class="flex flex-col gap-2">
              <label
                for="bootstrapDisplayName"
                class="text-sm font-medium text-gray-700 dark:text-zinc-300"
              >
                {{ t('auth.bootstrap_display_name') }}
              </label>
              <InputText
                id="bootstrapDisplayName"
                v-model="form.displayName"
                :invalid="getFieldInvalid('displayName')"
                autocomplete="name"
                maxlength="255"
                :placeholder="t('auth.bootstrap_display_name_placeholder')"
              />
            </div>

            <div class="flex flex-col gap-2">
              <label
                for="bootstrapUsername"
                class="text-sm font-medium text-gray-700 dark:text-zinc-300"
              >
                {{ t('auth.username') }}
              </label>
              <InputText
                id="bootstrapUsername"
                v-model="form.username"
                :invalid="getFieldInvalid('username') || usernameInvalid"
                autocomplete="username"
                autocapitalize="none"
                :spellcheck="false"
                :placeholder="t('auth.username_placeholder')"
              />
              <small v-if="usernameInvalid" class="text-red-300">
                {{ t('auth.username_invalid') }}
              </small>
            </div>

            <div class="flex flex-col gap-2">
              <label
                for="bootstrapPassword"
                class="text-sm font-medium text-gray-700 dark:text-zinc-300"
              >
                {{ t('auth.bootstrap_password') }}
              </label>
              <Password
                inputId="bootstrapPassword"
                v-model="form.password"
                :invalid="getFieldInvalid('password')"
                :feedback="false"
                toggleMask
                autocomplete="new-password"
                :placeholder="t('auth.bootstrap_password_placeholder')"
                inputClass="w-full"
                class="w-full"
              />
              <small v-if="passwordTooShort" class="text-red-300">
                {{ t('auth.password_min_length') }}
              </small>
            </div>

            <div class="flex flex-col gap-2">
              <label
                for="bootstrapPasswordConfirmation"
                class="text-sm font-medium text-gray-700 dark:text-zinc-300"
              >
                {{ t('auth.bootstrap_password_confirm') }}
              </label>
              <Password
                inputId="bootstrapPasswordConfirmation"
                v-model="form.passwordConfirmation"
                :invalid="getFieldInvalid('passwordConfirmation')"
                :feedback="false"
                toggleMask
                autocomplete="new-password"
                :placeholder="t('auth.bootstrap_password_confirm_placeholder')"
                inputClass="w-full"
                class="w-full"
              />
              <small v-if="confirmationTooShort" class="text-red-300">
                {{ t('auth.password_min_length') }}
              </small>
              <small v-if="passwordsMismatch" class="text-red-300">
                {{ t('auth.bootstrap_password_mismatch') }}
              </small>
            </div>

            <Button
              type="submit"
              :label="t('auth.bootstrap_submit')"
              icon="pi pi-check"
              :loading="form.processing"
              :disabled="submitDisabled"
              class="w-full"
            />
          </template>

          <template v-if="(props.externalProviders?.length ?? 0) > 0">
            <div v-if="props.localEnabled !== false" class="flex items-center gap-3 py-1">
              <div class="h-px flex-1 bg-zinc-700" />
              <span class="text-xs uppercase tracking-wide text-zinc-400">{{ t('auth.or') }}</span>
              <div class="h-px flex-1 bg-zinc-700" />
            </div>

            <p class="text-sm text-center text-zinc-400">{{ t('auth.bootstrap_submit_oauth') }}</p>

            <a
              v-for="provider in props.externalProviders"
              :key="provider"
              :href="providerHref(provider)"
              class="inline-flex w-full items-center justify-center gap-2 rounded-md border border-zinc-600 px-4 py-2 text-sm font-medium text-zinc-100 transition hover:border-zinc-500 hover:bg-zinc-800"
            >
              <i :class="providerIcon(provider)" aria-hidden="true" />
              <span>{{ providerLabel(provider) }}</span>
            </a>
          </template>
        </form>
      </template>
    </Card>
  </GuestLayout>
</template>
