/** The Accelfied growth plan (written 3 Nov 2026), shown on the admin Growth page. Plain Markdown for the <Markdown> renderer. */
export const GROWTH_PLAN = `
## Basic idea: Accelfied ek two-sided marketplace hai

Accelfied tabhi chalega jab dono taraf log hon: ek taraf **agencies** (jo kaam karti hain) aur doosri taraf **employers/clients** (jinko website, app, marketing ka kaam karwana hai). Clutch.co bhi aise hi chalta hai.

**Chicken-and-egg problem:** client tab aayega jab site pe achhi agencies aur real reviews honge. Agency tab paisa degi ($6 a month ya $59 a year, GST included, Verified ke liye) jab site pe clients aate honge. Isliye shuru mein ek side ko pehle khada karna padta hai, aur woh side hai agencies, kyunki unhe dhoondhna aur free listing dena aasaan hai.

**Flywheel (ghoomta pahiya):** ek baar ye chakra chal gaya to khud tez hota jaata hai:

1. Agencies list hoti hain aur apne clients se reviews mangwati hain.
2. Har agency aur har review se Google pe naye pages aur keywords bante hain.
3. Google se employers aate hain jo "best agency in Pune" jaisa search karte hain.
4. Employers aate hain to agencies ko leads milti hain, to woh Verified ke liye pay karti hain.
5. Paise aur traffic dekh kar aur agencies judti hain, aur chakra phir se ghoomta hai.

Neeche ke 8 steps isi pahiye ko alag alag jagah se dhakka dete hain.

## 1. Agency supply: pehle 500 se 1000 agencies

**Kya hai:** site pe pehle real agencies honi chahiye, warna employer aayega aur khaali page dekh kar chala jaayega. Isko "supply" kehte hain.

**Kaise kaam karta hai:**

1. **Agencies dhoondhna:** LinkedIn, GoodFirms aur Google Maps pe "web development company Jaipur" jaisa search karke agencies ki list banayein (naam, website, city, services, email).
2. **Free listing banana:** un agencies ki basic profile Accelfied pe bana dein, status "unclaimed". Rating aur reviews khaali rahenge jab tak real review na aaye (fake number nahi dikhana).
3. **Claim email bhejna:** agency ko email jaaye: "Aapki company Accelfied pe listed hai, apni work email se profile claim karein aur update karein." Claim ka flow pehle se bana hai: agency work email se claim karti hai, admin verify karta hai.
4. **Reviews mangwana:** claim ke baad agency apne purane clients ko review link bhejti hai. Review pehle "pending" rehta hai, admin approve karta hai, phir profile pe dikhta hai.

**Kyun kaam karta hai:**

- Agency ke liye free hai aur fayda hai (Google pe ek aur profile, leads ka mauka), isliye woh claim karti hai.
- Har review dene wala client khud ek employer hai. Woh pehli baar Accelfied dekhta hai, to bina paise ke employers ki taraf bhi traffic aata hai.
- Har agency apni profile LinkedIn pe share karti hai, ye free promotion hai.

**Kitna kaam:** agar 1000 emails bhejein aur 10 se 15% claim karein, to 100 se 150 active agencies milti hain. Ek do follow-up email bhejne se ye number badhta hai. (Ye industry ka andaza hai, Accelfied ka real data nahi.)

## 2. SEO: sabse bada aur free channel

**Kya hai:** SEO matlab Google pe bina ads ke upar aana. Employer jab Google pe "best app developers in Pune" likhta hai, to hum chahte hain pehla result Accelfied ka ho.

**City aur category pages kaise kaam karte hain:**

- Har **category** (App Development, Web Design, Digital Marketing...) aur har **city** (Pune, Jaipur, Bangalore...) ka mel ek alag page banta hai, jaise /agencies/mobile-app-development/india/pune.
- Ye pages database se apne aap bante hain: us city ki us category ki saari agencies, unki real rating aur review count.
- 30 categories aur 100 cities ho to 3000 pages bante hain. Har page ek alag Google search ko target karta hai. Clutch ka zyada traffic aise hi pages se aata hai.
- **Sitemap** ek list hai jo Google ko batati hai ki hamare paas kaun kaun se pages hain, taaki woh jaldi index kare. Ye kaam website pe ho chuka hai.

**Guides/blogs kaise kaam karte hain:**

- Employer kaam dene se pehle research karta hai: "Website banwane ka kharcha 2026", "App developer kaise chunein". Ye log abhi agency nahi dhoondh rahe, par jald dhoondhenge.
- Hafte mein 2 se 3 aisi guides likhein. Har guide ke andar related city/category page ka link ho ("Pune ke top web developers dekhein"). Isse reader guide se seedha agency list pe jaata hai.

**Kyun kaam karta hai:**

- Google se aane wala employer pehle se kaam dhoondh raha hai (high intent), isliye woh agency se contact karne ki sambhavna zyada hai.
- Ek baar page rank ho gaya to har mahine bina kharche traffic deta hai, ads ki tarah paisa band karne pe ruk nahi jaata.
- Dhyan rahe: SEO ka asar 3 se 6 mahine mein dikhta hai, isliye isko pehle din se shuru karna hai.
- Jitne zyada agencies aur reviews (Step 1), utne bhare hue pages, aur Google bhare hue pages ko hi upar rakhta hai. Khaali pages ko Google nazarandaaz karta hai, isliye jis page pe ek bhi agency nahi, use index nahi karwana chahiye.

## 3. Verified badge se backlinks

**Backlink kya hai:** jab kisi doosri website pe aapki site ka link hota hai, use backlink kehte hain. Google har backlink ko ek "vote" maanta hai: jitni zyada achhi sites aapko link karti hain, utna Google aapko bharosemand maanta hai aur upar rank karta hai.

**Badge kaise kaam karta hai:**

1. Agency $6/month ya $59/year (GST included) deke Verified banti hai (Razorpay se payment).
2. Dashboard mein use ek chhota code milta hai "Verified on Accelfied" badge ka, jo woh apni website ke footer ya homepage pe lagati hai.
3. Badge pe click karne se uski Accelfied profile khulti hai, jahan uske real reviews dikhte hain.

**Kyun kaam karta hai:**

- **Agency ka fayda:** uski site pe aane wale clients ko trust milta hai ("ye company verified hai, iske reviews hain").
- **Accelfied ka fayda 1 (SEO):** 200 agencies badge lagayein to 200 alag websites se backlink milte hain. Isse Accelfied ke saare pages ki ranking upar jaati hai.
- **Accelfied ka fayda 2 (traffic):** agency ki site pe aane wala employer badge pe click karke Accelfied pe aata hai aur doosri agencies bhi dekhta hai.
- **Brand:** har jagah "Accelfied" naam dikhta hai, to log naam pehchanne lagte hain.

Clutch aur GoodFirms dono yahi karte hain. Isko Step 1 ke baad isliye rakha hai kyunki pehle paying agencies chahiye.

## 4. Employers tak seedha pahunchna

**Kya hai:** SEO dheere kaam karta hai, isliye shuru ke mahino mein employers (jo kaam dete hain) tak khud jaana padta hai.

**Kaun hain ye employers:** startup founders, company ke HR heads (jinko hiring/IT vendors chahiye), marketing heads (jinko ads, SEO, website agency chahiye), aur chhote business owners.

**Kaise kaam karta hai:**

- **LinkedIn:** in logon ko connect karein aur kaam ki cheez bhejein, jaise "Pune ki top 10 verified app agencies, real reviews ke saath" ka link. Seedha "hamari site use karo" mat bolein, pehle value dein.
- **Startup communities:** Headstart, TiE, Nasscom jaisi communities ke events aur newsletters mein Accelfied ka zikr karwana. Ek community mein 1000 founders hote hain, ek partnership se sab tak pahunch jaate hain.
- **WhatsApp/Slack groups:** founders aur marketers ke groups mein log puchte rehte hain "koi achha developer batao?" Wahan Accelfied ka relevant page share karna.
- **Coworking spaces:** WeWork, 91springboard jaise spaces mein sainkdon startups hote hain. Unke saath tie-up: unke members ko "agency dhoondhne ke liye Accelfied" suggest ho.

**Kyun kaam karta hai:** ek baar employer ne Accelfied se achhi agency paa li, to agli baar woh khud aayega aur doston ko bhi batayega. Saath hi, ye employers kaam poora hone pe review dete hain, jo Step 1 ke reviews badhata hai.

## 5. Paid ads: thoda budget, sahi keywords

**Kya hai:** Google ya LinkedIn ko paise dekar apna ad dikhana. Har click ka paisa lagta hai (CPC, cost per click).

**Google Ads kaise kaam karta hai:**

- Hum keywords chunte hain jo "high-intent" hain, matlab search karne wala abhi kaam dena chahta hai: "hire web developer", "app development company in Pune". "Website kya hoti hai" jaise keywords pe paisa nahi lagana, wahan koi khareedne wala nahi.
- Ad pe click karke employer seedha us city/category page pe aaye (homepage pe nahi), jahan use turant matching agencies dikhen.

**LinkedIn Ads kaise kaam karta hai:** yahan keyword nahi, logon ko unki job se target karte hain: "Founder", "Marketing Head", "CTO", company size 10 se 500, India. Mehenga hai par sahi decision maker tak pahunchta hai.

**Kyun baad mein rakha hai:** ads band karte hi traffic band. Pehle site pe kaafi agencies aur reviews hone chahiye, taaki ad se aaya employer khaali page dekh ke wapas na jaaye aur paisa barbaad na ho. Pehle chhota budget lagakar dekhein ki ek employer lead kitne mein padti hai, phir badhayein.

## 6. Monthly "Top 10 Agencies" report

**Kya hai:** har mahine ek list publish karna, jaise "Top 10 App Development Agencies in India, November 2026". Ranking sirf real data se: approved reviews, average rating, review count, Verified status.

**Kaise kaam karta hai:**

1. Mahine ke end mein database se ranking nikalein (koi bhi fake number ya paisa dekar ranking nahi, warna trust khatam).
2. Ek page aur ek shareable image banayein.
3. Jo agencies list mein aayin, unhe email karein: "Congratulations, aap Top 10 mein hain" aur ek "Top 10 on Accelfied" badge dein.
4. Report ko tech/startup media (YourStory, Inc42 jaise) ko bhejein.

**Kyun kaam karta hai:**

- Agencies apni jeet LinkedIn aur apni website pe khushi se share karti hain, to free promotion aur backlinks milte hain.
- Media ko data-based story chahiye hoti hai, unka article = bada backlink + naye employers.
- Jo agencies list mein nahi aayin, woh zyada reviews mangwati hain taaki agle mahine aayein. Isse reviews aur badhte hain.

Isko baad mein rakha hai kyunki ranking ke liye kaafi reviews chahiye; 5 reviews wali list pe koi bharosa nahi karega.

## 7. Referral: log hi log laayein

**Kya hai:** jo agency kisi naye member ko Accelfied pe laaye, use inaam milta hai: ek mahina free Verified ($6 ki value).

**Kaise kaam karta hai:**

1. Har agency ke dashboard mein uska apna referral link ho, jaise accelfied.com/join?ref=brightpixel.
2. Agency ye link doosri agencies ya apne clients ko bhejti hai.
3. Koi us link se join karta hai aur shart poori karta hai (jaise nayi agency Verified ke liye pay kare, ya naya client project post kare), to system referral ko count karta hai.
4. Refer karne wali agency ka Verified ek mahina aage badh jaata hai, apne aap.

**Kyun kaam karta hai:**

- Agencies ek doosre ko jaanti hain aur unke clients bhi hote hain, to har agency ek chhota salesman ban jaati hai.
- Inaam paisa nahi, ek mahina service hai, to Accelfied ka asli kharcha bahut kam hai.
- Dost ki salaah pe aaya member zyada tikta hai.

**Dhyan rahe:** inaam tabhi mile jab naya member real ho (pay kare ya verify ho), warna log fake accounts bana ke free mahine le lenge.

## 8. Measure karna: kya chal raha hai, kya nahi

**Kya hai:** har hafte numbers dekhna ki employers kahan se aa rahe hain, aur jo channel kaam kar raha hai usme zyada time/paisa lagana.

**Do free tools:**

- **Google Analytics (GA4):** batata hai site pe kitne log aaye, kahan se aaye (Google search, LinkedIn, ads, WhatsApp link, badge click), aur unhone kya kiya (agency profile dekhi, contact kiya, project post kiya).
- **Google Search Console:** batata hai Google pe kaun se search words pe Accelfied dikha, kitni baar dikha, kitni baar click hua, aur kaun se pages index hue.

**Har hafte ye 5 numbers dekhein:**

- **Naye employers (sign up / project post):** demand side badh rahi hai ya nahi.
- **Agency contact / lead requests:** agencies ko asli fayda mil raha hai ya nahi.
- **Naye approved reviews:** trust badh raha hai ya nahi.
- **Naye Verified agencies (paid):** paisa aa raha hai ya nahi.
- **Search Console clicks:** SEO kaam kar raha hai ya nahi.

**Kaise kaam aata hai:** har link pe ek chhota tag lagayein (UTM, jaise ?utm_source=linkedin), taaki pata chale kaunsa employer kis channel se aaya. Agar LinkedIn se 50 employers aaye aur ads se 5, to ads ka paisa LinkedIn outreach pe lagayein. Bina measure kiye sab andaze pe chalta hai.

## Order, aur sab ek saath kaise judta hai

**Order kyun ye hai:** pehle maal (agencies + reviews), phir dukaan ka board (SEO), phir grahak bulana (outreach, ads). Ulta karenge to grahak khaali dukaan dekh ke chala jaayega.

### Phase 1: mahina 1 se 3

- **Kya karein:** Step 1 (agencies + reviews) aur Step 2 (SEO pages + guides).
- **Kab aage badhein:** jab 300+ claimed agencies aur bade cities mein bhare pages hon.

### Phase 2: mahina 3 se 6

- **Kya karein:** Step 3 (badge), Step 4 (employer outreach), Step 7 (referral).
- **Kab aage badhein:** jab har hafte employers aa rahe hon aur agencies pay kar rahi hon.

### Phase 3: mahina 6 ke baad

- **Kya karein:** Step 5 (paid ads), Step 6 (Top 10 report).
- **Kab aage badhein:** traction ke hisaab se budget badhayein.

Step 8 (measure) pehle din se chalta rahega.

**Paisa kaise aata hai:** employer ke liye Accelfied free hai. Kamai agencies se hoti hai: $6/month ya $59/year (GST included) Verified ke liye. Agency tabhi pay karegi jab use Accelfied se leads milen, aur leads tabhi milengi jab employers aayein. Isliye ye saare steps aakhir mein ek hi kaam karte hain: zyada employers laana, taaki agencies ke liye Verified ka paisa dena faayde ka sauda lage.

**Har step pahiye ko kahan dhakka deta hai:**

- Agencies aur reviews badhate hain: Step 1, 6, 7
- Google ranking badhati hai: Step 2, 3, 6
- Employers seedha laate hain: Step 4, 5
- Sahi jagah paisa lagwata hai: Step 8
`;
