<div dir="rtl">

# معماری و شواهد کارایی

| مسیر | شاهد فعلی | ارزیابی |
|---|---|---|
| پیشنهاد کالا | [SystemLookupsController، خط ۲۲۰](../src/YarnTrade.Api/Controllers/SystemLookupsController.cs#L220) | جست‌وجوی توکنی SQL، نرمال‌سازی روی ستون، تطبیق Contains، شمارش و صفحهٔ ۴۰ ردیفی. تبدیل روی ستون و تطبیق در هر جای متن دسترسی کارآمد با ایندکس عادی را محدود می‌کنند. |
| کد دقیق | [SystemLookupsController، خط ۱۳۹](../src/YarnTrade.Api/Controllers/SystemLookupsController.cs#L139) و [Migration کد](../src/YarnTrade.Api/Data/Migrations/20261204000200_YarnLookupIndex.cs) | ایندکس ستون محاسباتی در طرح آزموده‌شده با تنظیم نشست استفاده شد. هزینهٔ نگه‌داری ایندکس در ثبت و اثر پخش داده جداگانه اندازه‌گیری شود. |
| تعریف اشخاص و نخ | [PersonsGridController، خط ۱۰۶](../src/YarnTrade.Api/Controllers/PersonsGridController.cs#L106) و [YarnDefinitionGrid، خط ۶۱](../src/YarnTrade.Api/Controllers/YarnDefinitionGrid.cs#L61) | نمونه‌های AsNoTracking و فیلتر سرور وجود دارند. اشخاص برای حالت عمومی شمارش و OFFSET دارد. هزینهٔ Include و شمارش را با projection هم‌ارز بسنجید. |
| گزارش‌ها | [ServerReportQuery، خط ۵۵](../src/YarnTrade.Api/Controllers/ServerReportQuery.cs#L55) | سقف ۵۰۰ گزینهٔ فیلتر و صفحه‌بندی وجود دارد. عمق صفحه، شمارش و حالت رتبه‌بندی گزارش می‌توانند هزینه را افزایش دهند. برای حرکت ترتیبی، Keyset با مرتب‌سازی قطعی آزموده شود. |
| ورودی مرورگر | [SystemLookup، خط ۴۸](../frontend/src/components/base-form/SystemLookup.tsx#L48) و [جدول مشترک، خط ۲۱۹](../frontend/src/components/base-form/BaseFormGridBoundary.tsx#L219) | انتخابگر ۱۴۰ و جدول ۳۰۰ میلی‌ثانیه مکث دارند. انتخابگر درخواست قدیمی را لغو و با شمارهٔ درخواست از نمایش پاسخ قدیمی جلوگیری می‌کند. قرارداد لغو و جابه‌جایی نتایج هر فرم باید در مسیر واقعی جدا بررسی شود. |
| شروع فرم | [App، خط ۱۵](../frontend/src/App.tsx#L15) | تقسیم بار بر اساس مسیر، پیش‌بارگیری بخشی از خرید و فروش و نگه‌داری تب‌های دیده‌شده وجود دارد. صورت‌حساب اندازهٔ bundle تولید، حافظهٔ تب باز و شبکه هنوز در دست نیست. |
| انتقال پاسخ و EF | [Program، خط ۶۳](../src/YarnTrade.Api/Program.cs#L63) و [خط ۸۴](../src/YarnTrade.Api/Program.cs#L84) | SQL Server با EF Core، AddDbContext و retry ثبت شده و فشرده‌سازی پاسخ پیکربندی شده است. Pool اتصال متعلق به درایور است و Pool کانتکست موضوع جداست. فعال بودن عملی فشرده‌سازی و اشباع Pool با بار باید سنجیده شود. |
| ثبت حواله | [DispatchOrdersController، خط ۱۵۹](../src/YarnTrade.Api/Controllers/DispatchOrdersController.cs#L159) و [خط ۲۲۹](../src/YarnTrade.Api/Controllers/DispatchOrdersController.cs#L229) | نمونهٔ واقعی معماری ترکیبی، SQL پارامتریِ گروهی با OPENJSON در تراکنش و plan hint محدود به درج. آزمون هم‌زمانی Focused گذشت. |

## عملیات حیاتی کسب‌وکار

کلیدهای موجود حرکت و لایهٔ موجودی و طرح‌های جست‌وجوی مقدار قابل فروش در اولویت بررسی هستند. قبل از افزودن ایندکس ترکیبی یا پوششی، اثر فیلتر کالا، رنگ و انبار، JOIN، ترتیب برداشت و نوشتن همزمان را در طرح واقعی ثبت کنید. مسیرهای فروش، برگشت و ابطال باید با موجودی و گردش ثبت‌شده تطبیق داده شوند. برای خواندن گزارش، سازگاری چند فرمان SQL و حافظهٔ بیش از نیاز را مستقل از صحت تراکنش‌های نوشتن بسنجید. آزمون Snapshot فقط در محیط دائمی آزمایش مجاز است. [معیارهای کارایی](PERFORMANCE_STANDARDS.md)

## انتخاب روش SQL

EF Core بهینه و projection محدود مبنای نگه‌داری عملیات عادی است. برای یک عملیات منتخب، همان SQL، پارامتر، داده و نتیجه را با EF، SqlClient، Dapper، batch، فراخوانی پارامتری و Stored Procedure نسخه‌بندی‌شده مقایسه کنید. تفاوت تعداد رفت‌وبرگشت، Logical Reads و CPU SQL از سربار driver و materialization جدا ثبت شود. استفادهٔ مجدد SQL از طرح در عبارت پارامتری با شکل ثابت ممکن است. Pool کانتکست و compiled query بعد از اندازه‌گیری سربار برنامه ارزش ارزیابی دارند. ساخت و حذف رویه در هر درخواست به چرخهٔ جست‌وجو DDL اضافه می‌کند. [مستندات اجرای SQL پارامتری](https://learn.microsoft.com/en-us/sql/relational-databases/system-stored-procedures/sp-executesql-transact-sql) · [کارایی پیشرفتهٔ EF Core](https://learn.microsoft.com/en-us/ef/core/performance/advanced-performance-topics)

## برنامهٔ بررسی SQL و شبکه

- Indexهای clustered و nonclustered، یکتا، ترکیبی، covering و filtered را با طرح واقعی و وابستگی به مسیر ثبت بررسی کنید. آمار، تبدیل ضمنی، parameter sniffing، PSP، fragmentation و index بلااستفاده تا نمونه‌برداری SQL باز هستند. حذف و افزودن ایندکس باید با ثبت و ویرایش هم سنجیده شود.
- برای N+1، over-fetching، Split Query و change tracking ابتدا تعداد دستور SQL و تعداد ردیف خوانده‌شده در هر درخواست ثبت شود. سپس allocation، Pool connection و Thread Pool در بار پیوسته سنجیده شوند. وضعیت چند فایل به هر فرم تعمیم داده نمی‌شود.
- Query Store برای تاریخچهٔ طرح، زمان و انتظار، و Extended Events برای بن‌بست و blocking آزمایشگاه مناسب‌اند. با DMVها مصرف نسخه‌ها، TempDB، لاگ و اتصال بررسی شود. برای مشاهدهٔ پایدار از شناسهٔ هم‌بستگی مرورگر، API و SQL و ثبت نمونه‌ای استفاده شود. وضعیت فعلی Query Store و OpenTelemetry روی سرور مقصد تأیید نشده است. [مستندات Query Store](https://learn.microsoft.com/en-us/sql/relational-databases/performance/monitoring-performance-by-using-the-query-store)
- RCSI با همان بار ترکیبی در دو پایگاه آزمایشی مقایسه شود. اثر خواندن در کنار نوشتن، انتظار، صحت جمع‌ها و حجم نسخه‌ها جدا اندازه‌گیری شود. بن‌بست رقابت دو نویسنده مسیر اصلاح مستقل دارد. نتیجهٔ RCSI به مجوز تغییر محیط اصلی تبدیل نمی‌شود. [راهنمای قفل و نسخه‌بندی](https://learn.microsoft.com/en-us/sql/relational-databases/sql-server-transaction-locking-and-row-versioning-guide)
- در مرورگر نسخهٔ تولید، دریافت نخستین بایت، انتقال JSON، خواندن JSON، رندر و مکث ورودی را جدا بسنجید. شبکه با تأخیر، پهنای باند محدود، قطع و اتصال مجدد آزموده شود. بارگیری نرخ ارزی بیرونی در آزمون مستقل باشد تا زمان SQL با اختلال شبکهٔ بیرونی جمع نشود.

</div>
