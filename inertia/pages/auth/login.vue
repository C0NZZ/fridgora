<script setup lang="ts">
import { LOGIN_IDENTIFIER_PATTERN } from '#shared/local_credentials'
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
import Checkbox from 'primevue/checkbox'
import Divider from 'primevue/divider'
import Message from 'primevue/message'
import { computed } from 'vue'
import { useI18n } from '~/composables/use_i18n'
import { useAppPath } from '~/composables/use_app_path'
import type { SharedProps } from '~/types'

const props = defineProps<{
  externalProviders?: Array<ExternalAuthProvider>
  allowLocalRegistration?: boolean
  localEnabled?: boolean
  mailEnabled?: boolean
  returnTo?: string | null
}>()

const { t } = useI18n()
const appPath = useAppPath()
const page = usePage<SharedProps>()

const form = useForm({
  username: '',
  password: '',
  rememberMe: false,
  returnTo: props.returnTo ?? '',
})

const usernameInvalid = computed(() => {
  if (form.username.length === 0) return false
  return !LOGIN_IDENTIFIER_PATTERN.test(form.username.trim())
})
const flashInputErrorsBag = computed(
  () =>
    (((page.props.flash as any)?.inputErrorsBag ?? {}) as Record<string, string[] | undefined>) ||
    {}
)
const usernameError = computed(
  () => form.errors.username || flashInputErrorsBag.value.username?.[0]
)
const passwordError = computed(
  () => form.errors.password || flashInputErrorsBag.value.password?.[0]
)
const firstErrorMessage = computed(() => usernameError.value || passwordError.value)
const submitDisabled = computed(
  () =>
    form.processing ||
    form.username.trim().length === 0 ||
    usernameInvalid.value ||
    form.password.length === 0
)

function submit() {
  if (submitDisabled.value) return

  form.post(appPath('/login'), {
    onFinish: () => form.reset('password'),
  })
}
function providerHref(provider: ExternalAuthProvider): string {
  const base = appPath(`/auth/${provider}/redirect`)
  return props.returnTo ? `${base}?returnTo=${encodeURIComponent(props.returnTo)}` : base
}
</script>

<template>
  <GuestLayout>
    <Head :title="t('auth.title')" />

    <Card>
      <template #content>
        <form @submit.prevent="submit" class="space-y-5">
          <Message v-if="firstErrorMessage" severity="error" :closable="false">
            {{ firstErrorMessage }}
          </Message>

          <template v-if="localEnabled !== false">
            <div class="flex flex-col gap-2">
              <label for="username" class="text-sm font-medium text-gray-700 dark:text-zinc-300">
                {{ t('auth.login_identifier') }}
              </label>
              <InputText
                id="username"
                v-model="form.username"
                :invalid="!!usernameError || usernameInvalid"
                autocomplete="username"
                autocapitalize="none"
                :spellcheck="false"
                autofocus
                :placeholder="t('auth.login_identifier_placeholder')"
              />
              <small v-if="usernameInvalid" class="text-red-300">
                {{ t('auth.login_identifier_invalid') }}
              </small>
            </div>

            <div class="flex flex-col gap-2">
              <label for="password" class="text-sm font-medium text-gray-700 dark:text-zinc-300">
                {{ t('auth.password') }}
              </label>
              <Password
                inputId="password"
                v-model="form.password"
                :invalid="!!form.errors.password"
                :feedback="false"
                toggleMask
                autocomplete="current-password"
                :placeholder="t('auth.password_placeholder')"
                inputClass="w-full"
                class="w-full"
              />
            </div>

            <div class="flex items-center gap-2">
              <Checkbox inputId="rememberMe" v-model="form.rememberMe" :binary="true" />
              <label
                for="rememberMe"
                class="cursor-pointer text-sm text-gray-700 dark:text-zinc-300"
              >
                {{ t('auth.remember_me') }}
              </label>
            </div>

            <div class="flex items-center justify-between text-sm">
              <a
                v-if="mailEnabled !== false"
                :href="appPath('/forgot-password')"
                class="text-zinc-300 hover:text-zinc-100"
              >
                {{ t('auth.forgot_password_link') }}
              </a>
              <a
                v-if="allowLocalRegistration"
                :href="appPath('/register')"
                class="text-zinc-300 hover:text-zinc-100"
              >
                {{ t('auth.register_link') }}
              </a>
            </div>

            <Button
              type="submit"
              :label="t('auth.submit')"
              icon="pi pi-sign-in"
              :loading="form.processing"
              :disabled="submitDisabled"
              class="w-full"
            />
          </template>

          <template v-if="(externalProviders?.length ?? 0) > 0">
            <Divider
              v-if="localEnabled !== false"
              class="text-gray-400 dark:text-zinc-500"
              align="center"
            >
              <span
                class="text-sm text-gray-400 dark:text-zinc-500 bg-zinc-900/90 px-1 shadow-zinc-950/80 backdrop-blur-sm"
                >{{ t('auth.or') }}</span
              >
            </Divider>

            <p class="text-sm text-center text-gray-400 dark:text-zinc-400">
              {{ t('auth.sign_in_via') }}
            </p>

            <Button
              v-for="provider in externalProviders"
              :key="provider"
              as="a"
              :href="providerHref(provider)"
              :label="providerLabel(provider)"
              :icon="providerIcon(provider)"
              severity="secondary"
              outlined
              class="w-full"
            />
          </template>
        </form>
      </template>
    </Card>
  </GuestLayout>
</template>
