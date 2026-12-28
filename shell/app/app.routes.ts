import { Routes } from '@angular/router';

import { Stage } from './pages/stage';
import { Register } from './pages/register';
import { Home } from './pages/home';

/**
 * 视图切换交给路由，不是靠一个 selectedId 变量。
 * 好处是刷新页面不会丢状态，也不用自己维护"当前是谁"的同步。
 *
 * 注意壳层路由**不能用 `/plugins/:id`**：插件页面本身托管在 `/plugins/<id>/` 下，
 * 两者只差一个尾斜杠。撞在一起的话，将来改静态托管行为就会把壳层路由吃掉。
 * 所以壳层用 `/view/:id`。
 */
export const routes: Routes = [
  { path: '', component: Home },
  { path: 'view/:id', component: Stage },
  { path: 'register', component: Register },
  { path: '**', redirectTo: '' },
];
