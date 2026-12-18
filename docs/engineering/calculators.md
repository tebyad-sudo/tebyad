# ماشین‌حساب‌های بالینی (اعلانی)

نسخه سند: `v1.0` · کد: `0.3.0` · ۲۰۲۶-۱۲-۱۸ · ردیف ۱۸ معماری · ADR-0013 · کد: `packages/shared/src/calculator.ts`، `modules/calculators`

ماشین‌حساب **داده JSON** است، نه کد. ادمین محتوا آن را در پنل می‌سازد؛ همان موتور در سرور (اعتبارسنجی و آزمون پیش از انتشار)
و در مرورگر (نتیجه فوری و آفلاین) اجرا می‌شود. هیچ `eval`، `Function`، دسترسی به property یا حلقه‌ای وجود ندارد.

## ۱. ساختار تعریف

```json
{
  "inputs": [
    { "key": "weight", "label": "وزن", "type": "number", "unit": "kg", "min": 1, "max": 400 },
    { "key": "height", "label": "قد", "type": "number", "unit": "cm", "min": 30, "max": 250 },
    { "key": "sex", "label": "جنس", "type": "select", "options": [{ "value": 1, "label": "مرد" }, { "value": 0, "label": "زن" }] }
  ],
  "variables": [{ "key": "h_m", "expr": "height / 100" }],
  "outputs": [{
    "key": "bmi", "label": "BMI", "expr": "weight / h_m ^ 2", "unit": "kg/m²", "decimals": 1,
    "bands": [
      { "when": "bmi < 18.5", "text": "کم‌وزن", "level": "warning" },
      { "when": "bmi < 25", "text": "طبیعی", "level": "normal" },
      { "when": "bmi >= 25", "text": "اضافه‌وزن", "level": "warning" }
    ]
  }],
  "references": ["منبع فرمول"]
}
```

- `type`: `number` | `select` (هر گزینه یک عدد، مثلاً امتیاز) | `boolean` (۰/۱).
- `key`ها: حروف کوچک لاتین، رقم و `_`، حداکثر ۴۰؛ نام توابع و کلمات رزرو مجاز نیستند.
- `variables` به ترتیب محاسبه می‌شوند و می‌توانند از ورودی‌ها و متغیرهای قبلی استفاده کنند.
- `bands`: اولین `when` درست نمایش داده می‌شود.

## ۲. زبان عبارت

| اولویت (کم به زیاد) | عملگر |
|---|---|
| شرطی | `cond ? a : b` |
| منطقی | `or`، `and`، `not` |
| مقایسه | `==` `!=` `<` `<=` `>` `>=` (نتیجه ۰ یا ۱) |
| جمع | `+` `-` |
| ضرب | `*` `/` `%` |
| یکانی و توان | `-x`، `^` (راست‌به‌چپ) |

توابع: `min` `max` `abs` `round(x, digits)` `floor` `ceil` `sqrt` `pow` `ln` `log10` `exp` `clamp(x, lo, hi)` `if(c, a, b)`.
سقف طول عبارت ۲۰۰۰ نویسه. نتیجه غیرعددی (تقسیم بر صفر، جذر منفی) خطای قابل نمایش می‌دهد.

## ۳. چرخه انتشار

1. `POST /api/admin/calculators` (پیش‌نویس) با `definition` و `testCases`.
2. `POST /api/admin/calculators/preview` اجرای آزمایشی بدون ذخیره.
3. `POST /api/admin/calculators/:id/status` `published` — **فقط اگر همه موارد آزمون پاس شوند** (`runTestCases`، تحمل پیش‌فرض
   ۰٫۰۱، و `expectedBands` اختیاری). ویرایش ماشین‌حساب منتشرشده آن را به پیش‌نویس برمی‌گرداند. همه تغییرات در `audit_logs`.
4. کاربران: `GET /api/calculators`، `GET /api/calculators/:slug`، `POST /api/calculators/:slug/compute` (اشتراک فعال لازم).

وب: `components/calculator-form.tsx` (محاسبه در مرورگر)، `app/calculators/`، پنل `app/admin/calculators-admin.tsx`، و نسخه
آفلاین در `/offline`. نشانک مقاله‌ها (`/api/me/bookmarks`) هم در همین نسخه اضافه شد.

## ۴. آزمون

`packages/shared/src/calculator.spec.ts` (تجزیه، اولویت، امنیت: `constructor`/`__proto__` و property مجاز نیستند، آزمون‌ها)،
`test/calculators.e2e-spec.ts` (انتشار فقط با آزمون سبز، محاسبه، دسترسی، نشانک).
