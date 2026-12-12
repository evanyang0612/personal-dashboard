/*
  名言佳句 (主面板最上面)：每天一句，點一下換下一句。
  zh = 中文 (中文介面用)；en = 英文 (英文介面用)；plain = 古文的白話翻譯 (只翻原文，不加延伸)；orig = "en" 表示原文是英文 (中文介面只顯示翻譯)
  by / byEn = 出處。要加句子直接加在陣列裡。
  Loaded in the browser as window.QUOTES / window.quoteOfDay; required by test/quotes.test.js.
*/
const QUOTES = [
  // ── 老子《道德經》──
  { zh: "上善若水。水善利萬物而不爭。", plain: "最高的善就像水一樣。水善於滋養萬物，卻不與萬物相爭。", en: "The highest good is like water: it benefits all things and does not contend.", by: "老子《道德經》第八章", byEn: "Laozi, Tao Te Ching, ch. 8" },
  { zh: "知人者智，自知者明。勝人者有力，自勝者強。", plain: "能了解別人的人是聰明，能了解自己的人才是明智。能勝過別人的人是有力量，能戰勝自己的人才是真正的強大。", en: "Knowing others is wisdom; knowing yourself is enlightenment. Mastering others takes force; mastering yourself is true strength.", by: "老子《道德經》第三十三章", byEn: "Laozi, Tao Te Ching, ch. 33" },
  { zh: "知足不辱，知止不殆，可以長久。", plain: "知道滿足就不會受到屈辱，知道適可而止就不會遭遇危險，這樣才能長久。", en: "Know contentment and you will not be disgraced; know when to stop and you will not be endangered. Thus you can endure.", by: "老子《道德經》第四十四章", byEn: "Laozi, Tao Te Ching, ch. 44" },
  { zh: "禍莫大於不知足，咎莫大於欲得。", plain: "沒有比不知足更大的禍害，沒有比貪得無厭更大的過錯。", en: "No disaster is greater than not knowing contentment; no fault is greater than the desire to acquire.", by: "老子《道德經》第四十六章", byEn: "Laozi, Tao Te Ching, ch. 46" },
  { zh: "禍兮福之所倚，福兮禍之所伏。", plain: "災禍啊，幸福就倚靠在它旁邊；幸福啊，災禍就藏伏在它裡面。", en: "Fortune leans on misfortune; misfortune hides within fortune.", by: "老子《道德經》第五十八章", byEn: "Laozi, Tao Te Ching, ch. 58" },
  { zh: "天下難事，必作於易；天下大事，必作於細。", plain: "天下的難事，一定從容易的地方做起；天下的大事，一定從細微的地方做起。", en: "Difficult things in the world must be done while they are easy; great things must be done while they are small.", by: "老子《道德經》第六十三章", byEn: "Laozi, Tao Te Ching, ch. 63" },
  { zh: "其安易持，其未兆易謀。", plain: "局面安定的時候容易維持；事情還沒有出現徵兆的時候容易謀劃。", en: "What is at rest is easy to hold; what has not yet shown signs is easy to plan for.", by: "老子《道德經》第六十四章", byEn: "Laozi, Tao Te Ching, ch. 64" },
  { zh: "合抱之木，生於毫末；九層之臺，起於累土；千里之行，始於足下。", plain: "兩臂才能合抱的大樹，是從細小的嫩芽長成的；九層的高臺，是從一筐筐泥土堆起來的；千里的遠行，是從腳下的第一步開始的。", en: "A tree too wide to embrace grows from a tiny shoot; a nine-story terrace rises from a heap of earth; a journey of a thousand miles begins beneath your feet.", by: "老子《道德經》第六十四章", byEn: "Laozi, Tao Te Ching, ch. 64" },
  { zh: "民之從事，常於幾成而敗之。慎終如始，則無敗事。", plain: "人們做事，常常在快要成功的時候失敗。到最後都像開始時一樣謹慎，就不會失敗了。", en: "People often fail when they are on the verge of success. Be as careful at the end as at the beginning, and nothing will fail.", by: "老子《道德經》第六十四章", byEn: "Laozi, Tao Te Ching, ch. 64" },
  { zh: "企者不立，跨者不行。", plain: "踮起腳尖的人站不穩，跨大步走的人走不遠。", en: "One who stands on tiptoe cannot stand firm; one who strides too far cannot keep walking.", by: "老子《道德經》第二十四章", byEn: "Laozi, Tao Te Ching, ch. 24" },
  { zh: "夫唯不爭，故天下莫能與之爭。", plain: "正因為他不與人相爭，所以天下沒有人能和他相爭。", en: "Because one does not contend, no one in the world can contend with one.", by: "老子《道德經》第二十二章", byEn: "Laozi, Tao Te Ching, ch. 22" },
  { zh: "大器晚成，大音希聲。", plain: "最大的器物最晚才完成，最大的聲音反而聽不到聲響。", en: "The great vessel is completed late; the great sound is barely heard.", by: "老子《道德經》第四十一章", byEn: "Laozi, Tao Te Ching, ch. 41" },
  { zh: "為學日益，為道日損。", plain: "追求學問，知識一天比一天增加；追求大道，欲望和妄念一天比一天減少。", en: "In pursuit of learning, every day something is added; in pursuit of the Way, every day something is let go.", by: "老子《道德經》第四十八章", byEn: "Laozi, Tao Te Ching, ch. 48" },
  { zh: "知者不言，言者不知。", plain: "真正懂得的人不隨便說，隨便說的人並不真正懂得。", en: "Those who know do not speak; those who speak do not know.", by: "老子《道德經》第五十六章", byEn: "Laozi, Tao Te Ching, ch. 56" },

  // ── 莊子 ──
  { zh: "吾生也有涯，而知也無涯。以有涯隨無涯，殆已。", plain: "我的生命是有限的，而知識是無限的。用有限的生命去追求無限的知識，必定疲憊不堪。", en: "My life has a limit, but knowledge has none. To chase the limitless with the limited is perilous.", by: "《莊子・養生主》", byEn: "Zhuangzi, “The Secret of Caring for Life”" },
  { zh: "依乎天理，批大郤，導大窾，因其固然。", plain: "順著牛身體天然的紋理，劈開筋骨之間的大縫隙，把刀導進骨節之間的空隙，依照牛本來的結構下刀。", en: "Follow the natural grain: strike at the big gaps, guide the blade through the big hollows, go along with how things already are.", by: "《莊子・養生主》", byEn: "Zhuangzi, “The Secret of Caring for Life”" },
  { zh: "且夫水之積也不厚，則其負大舟也無力。", plain: "而且水積聚得不夠深厚，就沒有力量承載大船。", en: "If water is not deep enough, it will not have the strength to bear a large boat.", by: "《莊子・逍遙遊》", byEn: "Zhuangzi, “Free and Easy Wandering”" },
  { zh: "鷦鷯巢於深林，不過一枝；偃鼠飲河，不過滿腹。", plain: "鷦鷯在深林裡築巢，需要的不過是一根樹枝；偃鼠到河邊喝水，需要的不過是喝飽肚子。", en: "The wren nests in the deep forest but uses only one branch; the mole drinks from the river but takes only a bellyful.", by: "《莊子・逍遙遊》", byEn: "Zhuangzi, “Free and Easy Wandering”" },
  { zh: "人皆知有用之用，而莫知無用之用也。", plain: "人們都知道有用的東西的用處，卻不知道無用的東西的用處。", en: "Everyone knows the use of the useful, but no one knows the use of the useless.", by: "《莊子・人間世》", byEn: "Zhuangzi, “In the World of Men”" },
  { zh: "井蛙不可以語於海者，拘於虛也；夏蟲不可以語於冰者，篤於時也。", plain: "不能和井底的青蛙談論大海，因為牠被所住的地方侷限；不能和夏天的蟲子談論冰，因為牠被生存的季節侷限。", en: "You cannot speak of the ocean to a frog in a well, bound by its space; nor of ice to a summer insect, bound by its season.", by: "《莊子・秋水》", byEn: "Zhuangzi, “Autumn Floods”" },
  { zh: "君子之交淡若水，小人之交甘若醴。", plain: "君子之間的交往清淡得像水，小人之間的交往甜膩得像甜酒。", en: "The friendship of the noble is plain as water; the friendship of the petty is sweet as wine.", by: "《莊子・山木》", byEn: "Zhuangzi, “The Mountain Tree”" },
  { zh: "泉涸，魚相與處於陸，相呴以濕，相濡以沫，不如相忘於江湖。", plain: "泉水乾了，魚一起困在陸地上，互相吐氣來濕潤對方，互相用口沫沾濕對方，倒不如在江湖裡自在悠游、彼此相忘。", en: "When the spring dries up, fish huddle on land, moistening each other with breath and foam. Better to forget each other in the rivers and lakes.", by: "《莊子・大宗師》", byEn: "Zhuangzi, “The Great and Venerable Teacher”" },

  // ── 卡內基 (Dale Carnegie)：《人性的弱點》= How to Win Friends and Influence People；《人性的優點》= How to Stop Worrying and Start Living ──
  { zh: "任何傻子都會批評、指責和抱怨——而大多數傻子也正是這麼做的。", orig: "en", en: "Any fool can criticize, condemn and complain — and most fools do.", by: "卡內基《人性的弱點》", byEn: "Dale Carnegie, How to Win Friends and Influence People" },
  { zh: "與人相處時要記住，我們面對的不是講邏輯的生物，而是有情緒的生物。", orig: "en", en: "When dealing with people, remember you are not dealing with creatures of logic, but with creatures of emotion.", by: "卡內基《人性的弱點》", byEn: "Dale Carnegie, How to Win Friends and Influence People" },
  { zh: "真心關心別人，兩個月內交到的朋友，比花兩年想讓別人關心你交到的還多。", orig: "en", en: "You can make more friends in two months by becoming interested in other people than you can in two years by trying to get other people interested in you.", by: "卡內基《人性的弱點》", byEn: "Dale Carnegie, How to Win Friends and Influence People" },
  { zh: "記住，一個人的名字，對他來說是任何語言中最甜美、最重要的聲音。", orig: "en", en: "Remember that a person's name is to that person the sweetest and most important sound in any language.", by: "卡內基《人性的弱點》", byEn: "Dale Carnegie, How to Win Friends and Influence People" },
  { zh: "在爭論中獲勝的唯一方法，就是避免爭論。", orig: "en", en: "The only way to get the best of an argument is to avoid it.", by: "卡內基《人性的弱點》", byEn: "Dale Carnegie, How to Win Friends and Influence People" },
  { zh: "如果你錯了，就迅速而坦率地承認。", orig: "en", en: "If you are wrong, admit it quickly and emphatically.", by: "卡內基《人性的弱點》", byEn: "Dale Carnegie, How to Win Friends and Influence People" },
  { zh: "活在「完全獨立的今天」裡。", orig: "en", en: "Live in day-tight compartments.", by: "卡內基《人性的優點》", byEn: "Dale Carnegie, How to Stop Worrying and Start Living" },
  { zh: "替你的憂慮設一張「停損單」：決定一件事值得多少煩惱，超過就不再給它更多。", orig: "en", en: "Put a “stop-loss” order on your worries. Decide just how much anxiety a thing may be worth — and refuse to give it any more.", by: "卡內基《人性的優點》", byEn: "Dale Carnegie, How to Stop Worrying and Start Living" },
  { zh: "不要去鋸木屑。（過去的事已經鋸完了，不必再鋸一次。）", orig: "en", en: "Don't try to saw sawdust.", by: "卡內基《人性的優點》", byEn: "Dale Carnegie, How to Stop Worrying and Start Living" },
  { zh: "接受無法避免的事實。", orig: "en", en: "Cooperate with the inevitable.", by: "卡內基《人性的優點》", byEn: "Dale Carnegie, How to Stop Worrying and Start Living" },
  { zh: "數算你的幸福，而不是你的煩惱。", orig: "en", en: "Count your blessings — not your troubles.", by: "卡內基《人性的優點》", byEn: "Dale Carnegie, How to Stop Worrying and Start Living" },

  // ── 其他 ──
  { zh: "智者一開始就做的事，愚者到最後才做。", orig: "en", en: "What the wise man does in the beginning, the fool does in the end.", by: "Warren Buffett 常引用（源自 Baltasar Gracián）", byEn: "Often quoted by Warren Buffett (after Baltasar Gracián)" },
];

// 每天固定一句 (本地日期 YYYY-MM-DD → 第幾天 mod 句數)，同一天重新整理不會變
function quoteOfDay(iso, list = QUOTES) {
  const [y, m, d] = String(iso).split("-").map(Number);
  const day = Math.floor(Date.UTC(y, m - 1, d) / 86400000);
  return ((day % list.length) + list.length) % list.length;
}

if (typeof window !== "undefined") Object.assign(window, { QUOTES, quoteOfDay });
if (typeof module !== "undefined") module.exports = { QUOTES, quoteOfDay };
