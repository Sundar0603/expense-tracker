import { createRouter, createWebHashHistory } from 'vue-router'

export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', name: 'dashboard', component: () => import('./views/DashboardView.vue') },
    { path: '/transactions', name: 'transactions', component: () => import('./views/TransactionsView.vue') },
    // The Friends page was removed; old links land on the Dashboard.
    { path: '/friends', redirect: '/' },
    { path: '/categories', name: 'categories', component: () => import('./views/CategoriesView.vue') },
    { path: '/categories/:id', name: 'category', component: () => import('./views/CategoryView.vue') },
    { path: '/rules', name: 'rules', component: () => import('./views/RulesView.vue') },
    { path: '/budgets', name: 'budgets', component: () => import('./views/BudgetsView.vue') },
    { path: '/insights', name: 'insights', component: () => import('./views/InsightsView.vue') },
    // Old address of a category's page, from before it moved under Categories.
    { path: '/insights/category/:id', redirect: (to) => `/categories/${String(to.params['id'])}` },
    { path: '/ai', name: 'ai', component: () => import('./views/AiView.vue') },
    // The Import page was removed; old links land on the Dashboard.
    { path: '/import', redirect: '/' },
    { path: '/settings', name: 'settings', component: () => import('./views/SettingsView.vue') }
  ]
})
