<template>
    <!-- Toasts sit at the top: the transport bar owns the bottom edge. -->
    <UApp :toaster="{ position: 'top-center', duration: 3500 }">
        <NuxtPage />
    </UApp>
</template>
