// fault catalogue: which 3D assembly, which part glows, Arabic names, where in the car
export const FAULTS = {
  outer_cv:        { asm: "corner",  part: "outerCV",   ar: "رأس العكس الخارجي",          en: "Outer CV joint",        sound: "طقطقة عند اللف" },
  inner_cv:        { asm: "corner",  part: "innerCV",   ar: "رأس العكس الداخلي",          en: "Inner CV joint",        sound: "خبطة مع الدعسة" },
  wheel_bearing:   { asm: "corner",  part: "bearing",   ar: "رمان بلي العجلة",            en: "Wheel hub bearing",     sound: "هدير يزيد مع السرعة" },
  brake_pads:      { asm: "corner",  part: "pads",      ar: "فحمات الفرامل",              en: "Brake pads",            sound: "صفير عند الفرملة" },
  brake_disc:      { asm: "corner",  part: "disc",      ar: "هوب الفرامل (الديسك)",       en: "Brake disc / rotor",    sound: "حك عند الفرملة" },
  strut_mount:     { asm: "corner",  part: "mount",     ar: "كرسي المساعد العلوي",        en: "Strut top mount",       sound: "طقة عند تحريك الدركسون" },
  shock:           { asm: "corner",  part: "strut",     ar: "المساعد (الدنجل)",           en: "Shock absorber / strut", sound: "دقة في المطبات" },
  sway_link:       { asm: "corner",  part: "swayLink",  ar: "قلب الميزان (وصلة عمود التوازن)", en: "Sway bar end link", sound: "خشخشة في الطرق الخشنة" },
  ball_joint:      { asm: "corner",  part: "ballJoint", ar: "الكرة السفلية (المقص)",      en: "Lower ball joint",      sound: "طقة في المطبات" },
  tie_rod:         { asm: "corner",  part: "tieRod",    ar: "ذراع الدركسون الطرفي",       en: "Tie-rod end",           sound: "طقة في الدركسون" },
  serpentine_belt: { asm: "belt",    part: "belt",      ar: "سير المكينة",                en: "Serpentine belt",       sound: "صفير عند التشغيل" },
  belt_tensioner:  { asm: "belt",    part: "tensioner", ar: "شدّاد السير",                en: "Belt tensioner",        sound: "خشخشة من السير" },
  alternator:      { asm: "belt",    part: "alternator",ar: "الدينمو",                    en: "Alternator",            sound: "ونين يزيد مع الدعسة" },
  water_pump:      { asm: "belt",    part: "waterPump", ar: "طرمبة الماء",                en: "Water pump",            sound: "صرير من قدام المكينة" },
  ac_compressor:   { asm: "belt",    part: "ac",        ar: "كمبروسر المكيف",             en: "A/C compressor",        sound: "خشخشة مع المكيف" },
  ps_pump:         { asm: "belt",    part: "psPump",    ar: "طرمبة الدركسون",             en: "Power-steering pump",   sound: "ونين عند اللف" },
  valve_lifter:    { asm: "engine",  part: "lifter",    ar: "التاكيهات / البلوف",         en: "Valve lifter (tappet)", sound: "تكتكة من فوق المكينة" },
  rod_knock:       { asm: "engine",  part: "rod",       ar: "سبيكة الذراع (البيلة)",      en: "Rod bearing",           sound: "دقة ثقيلة من تحت" },
  timing_chain:    { asm: "engine",  part: "chain",     ar: "الكاتينة وشدّادها",          en: "Timing chain & tensioner", sound: "شخشخة عند التشغيل البارد" },
  engine_mount:    { asm: "engine",  part: "engMount",  ar: "كرسي المكينة",               en: "Engine mount",          sound: "خبطة عند التعشيق" },
  starter:         { asm: "engine",  part: "starter",   ar: "السلف",                      en: "Starter motor",         sound: "طحن عند التشغيل" },
  exhaust_leak:    { asm: "exhaust", part: "gasket",    ar: "جوان منفولد العادم",          en: "Exhaust manifold gasket", sound: "تكتكة ونفخ" },
  heat_shield:     { asm: "exhaust", part: "shield",    ar: "الدرع الحراري للعادم",       en: "Exhaust heat shield",   sound: "رجّة معدنية" },
  muffler:         { asm: "exhaust", part: "muffler",   ar: "الدبة (الشكمان)",            en: "Muffler",               sound: "صوت عادم عالي" },
  cat_rattle:      { asm: "exhaust", part: "cat",       ar: "دبة الكاتلايزر (المحول الحفاز)", en: "Catalytic converter", sound: "خشخشة حصى تحت" },
  none:            { asm: null,      part: null,        ar: "لا يوجد عطل واضح",           en: "No clear fault",        sound: "" },
};

export const SIDE_AR = {
  front_left: "قدّام يسار", front_right: "قدّام يمين", rear_left: "ورا يسار", rear_right: "ورا يمين",
  engine: "المكينة", under: "تحت السيارة",
};

export const URGENCY = {
  ok:   { ar: "سليم",            c: "#3ecf8e" },
  safe: { ar: "تقدر تسوق عادي",  c: "#3ecf8e" },
  soon: { ar: "صلّحه قريب",      c: "#f5a524" },
  stop: { ar: "وقّف السواقة",    c: "#ff4d4f" },
};

// where the marker sits on the overview car for a result
export function locate(r) {
  const f = FAULTS[r.fault_id];
  if (!f || !f.asm) return null;
  if (f.asm === "corner") return r.side && r.side.startsWith("rear") ? r.side : (r.side === "front_right" ? "front_right" : "front_left");
  if (f.asm === "exhaust") return r.fault_id === "exhaust_leak" ? "engine" : (r.fault_id === "muffler" ? "rear_under" : "under");
  return "engine";
}
