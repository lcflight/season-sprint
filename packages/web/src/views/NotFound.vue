<template>
  <section class="not-found">
    <h1>Page not found</h1>
    <p>There's nothing at this address.</p>
    <router-link class="button btn-primary" to="/world-tour">Go to World Tour</router-link>
  </section>
</template>

<style scoped>
.not-found {
  display: grid;
  justify-items: center;
  gap: 16px;
  padding: 48px 16px;
}
.not-found h1 {
  margin: 0;
  color: var(--text-strong);
}
.not-found p {
  margin: 0;
}
.not-found .button {
  text-decoration: none;
}
</style>
