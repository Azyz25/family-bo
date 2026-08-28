# شجرة العائلة (Family Tree)

مكوّن React + TypeScript يعرض شجرة عائلة عربية كرسم SVG عضوي (جذع، أغصان، وأوراق تحمل الأسماء)، مبني بـ Vite.

## المكوّن

المكوّن الأساسي موجود في [`src/components/FamilyTree.tsx`](src/components/FamilyTree.tsx) ويصدّر:

- `FamilyTree` (افتراضي) — مكوّن React يرسم الشجرة انطلاقًا من كائن `FamilyNode`.
- `FamilyNode`, `ArabicFamilyTreeProps` وأنواع أخرى مساعدة.
- `computeLayout`, `getFamilyTreeSvgString` وأدوات هندسية أخرى.

مثال الاستخدام موجود في [`src/App.tsx`](src/App.tsx).

## التشغيل محليًا

```bash
npm install
npm run dev
```

## البناء للإنتاج

```bash
npm run build
npm run preview
```

## النشر على Vercel

المشروع جاهز للنشر مباشرة على Vercel (مبني بـ Vite):

1. اذهب إلى [vercel.com/new](https://vercel.com/new) واستورد هذا المستودع من GitHub.
2. Vercel سيكتشف تلقائيًا أنه مشروع Vite (Build Command: `npm run build`, Output Directory: `dist`) — الإعدادات موجودة أيضًا في `vercel.json`.
3. اضغط Deploy.

بدلًا من ذلك عبر Vercel CLI:

```bash
npm i -g vercel
vercel
```
