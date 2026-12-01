// Widget da sequência (Queizy 2.0.4). Desenho escolhido pelo Felipe em 01/12/2026: opção B (fundo Volt
// quando a lição do dia foi feita, tinta quando falta) com as bolinhas da semana da opção A.
// Só lê o retrato que o app grava no App Group (apps/mobile/lib/streakWidget.ts, chave
// "streak_widget_snapshot"); nunca fala com o servidor. A virada do dia e a semana seguem a mesma regra
// do Android (lib/streakWidget.ts: dayView, weekFor, widgetTexts, nextLine).
import SwiftUI
import WidgetKit

private let appGroup = "group.com.hubacademy.charlotte"
private let snapshotKey = "streak_widget_snapshot"

private func hex(_ v: UInt32, _ a: Double = 1) -> Color {
  Color(red: Double((v >> 16) & 0xFF) / 255, green: Double((v >> 8) & 0xFF) / 255, blue: Double(v & 0xFF) / 255, opacity: a)
}
private let ink = hex(0x16131F)
private let volt = hex(0xDCFF4A)
private let paper = hex(0xFAF7F0)

struct StreakSnapshot: Decodable {
  let day: String
  let streak: Int
  let practicedToday: Bool
  let lang: String
  let week: [String]?
  let next: String?
}

struct StreakView {
  let streak: Int?
  let doneToday: Bool
  let pt: Bool
  let week: [String]   // 7 dias, segunda a domingo: done | frozen | today | missed | future
  let next: String?
}

private func ymd(_ s: String) -> Date? {
  let f = DateFormatter()
  f.locale = Locale(identifier: "en_US_POSIX")
  f.timeZone = TimeZone(identifier: "UTC")
  f.dateFormat = "yyyy-MM-dd"
  return f.date(from: s)
}

private func localDay(_ date: Date) -> String {
  let f = DateFormatter()
  f.calendar = Calendar(identifier: .gregorian)
  f.locale = Locale(identifier: "en_US_POSIX")
  f.timeZone = TimeZone.current
  f.dateFormat = "yyyy-MM-dd"
  return f.string(from: date)
}

private func daysBetween(_ from: String, _ to: String) -> Int {
  guard let a = ymd(from), let b = ymd(to) else { return 99 }
  return Int((b.timeIntervalSince(a) / 86400).rounded())
}

/// 0 = segunda ... 6 = domingo.
private func weekdayIndex(_ day: String) -> Int {
  guard let d = ymd(day) else { return 0 }
  var cal = Calendar(identifier: .gregorian)
  cal.timeZone = TimeZone(identifier: "UTC")!
  return (cal.component(.weekday, from: d) + 5) % 7
}

private func deviceIsPt() -> Bool {
  (Locale.preferredLanguages.first ?? "").lowercased().hasPrefix("pt")
}

func readSnapshot() -> StreakSnapshot? {
  guard let raw = UserDefaults(suiteName: appGroup)?.string(forKey: snapshotKey),
        let data = raw.data(using: .utf8) else { return nil }
  return try? JSONDecoder().decode(StreakSnapshot.self, from: data)
}

private func weekFor(_ snap: StreakSnapshot?, today: String) -> [String] {
  let ti = weekdayIndex(today)
  let onlyToday = (0..<7).map { $0 == ti ? "today" : "future" }
  guard let s = snap, let w = s.week, w.count == 7 else { return onlyToday }
  let diff = daysBetween(s.day, today)
  if diff <= 0 { return w.enumerated().map { $0.offset == ti && s.practicedToday ? "done" : $0.element } }
  let si = weekdayIndex(s.day)
  if diff > 6 || ti <= si { return onlyToday }
  return (0..<7).map { i in
    if i < si { return w[i] }
    if i == si { return s.practicedToday ? "done" : "missed" }
    if i < ti { return "missed" }
    if i == ti { return "today" }
    return "future"
  }
}

/// Mesmo dia: como está. Dia seguinte: sequência vale, lição pendente. 2 dias ou mais: sem número.
func dayView(_ snap: StreakSnapshot?, at date: Date) -> StreakView {
  let today = localDay(date)
  let week = weekFor(snap, today: today)
  guard let s = snap else { return StreakView(streak: nil, doneToday: false, pt: deviceIsPt(), week: week, next: nil) }
  let pt = s.lang == "pt"
  let diff = daysBetween(s.day, today)
  if diff <= 0 { return StreakView(streak: s.streak, doneToday: s.practicedToday, pt: pt, week: week, next: s.next) }
  if diff == 1 { return StreakView(streak: s.streak, doneToday: false, pt: pt, week: week, next: s.next) }
  return StreakView(streak: nil, doneToday: false, pt: pt, week: week, next: s.next)
}

struct StreakEntry: TimelineEntry {
  let date: Date
  let view: StreakView
}

struct StreakProvider: TimelineProvider {
  func placeholder(in context: Context) -> StreakEntry {
    StreakEntry(date: Date(), view: StreakView(streak: 12, doneToday: true, pt: deviceIsPt(),
      week: ["done", "done", "frozen", "done", "done", "future", "future"], next: nil))
  }

  func getSnapshot(in context: Context, completion: @escaping (StreakEntry) -> Void) {
    let snap = readSnapshot()
    if context.isPreview && snap == nil {
      completion(placeholder(in: context))
      return
    }
    completion(StreakEntry(date: Date(), view: dayView(snap, at: Date())))
  }

  // Uma entrada agora e uma em cada uma das próximas meias-noites: o "feita hoje" vira
  // "pratique hoje" na virada do dia sem o app abrir. O app pede recarga ao mudar a sequência.
  func getTimeline(in context: Context, completion: @escaping (Timeline<StreakEntry>) -> Void) {
    let snap = readSnapshot()
    let now = Date()
    var entries = [StreakEntry(date: now, view: dayView(snap, at: now))]
    let cal = Calendar.current
    var midnight = cal.startOfDay(for: now)
    for _ in 0..<3 {
      guard let next = cal.date(byAdding: .day, value: 1, to: midnight) else { break }
      midnight = next
      let at = midnight.addingTimeInterval(1)
      entries.append(StreakEntry(date: at, view: dayView(snap, at: at)))
    }
    completion(Timeline(entries: entries, policy: .atEnd))
  }
}

/// Mesma chama da tela da sequência (components/streak/StreakCelebration.tsx), viewBox 100x120.
struct FlameShape: Shape {
  let inner: Bool
  func path(in rect: CGRect) -> Path {
    let sx = rect.width / 100, sy = rect.height / 120
    func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: rect.minX + x * sx, y: rect.minY + y * sy) }
    var path = Path()
    if !inner {
      path.move(to: p(50, 4))
      path.addCurve(to: p(84, 74), control1: p(58, 26), control2: p(84, 42))
      path.addCurve(to: p(50, 116), control1: p(84, 99), control2: p(67, 116))
      path.addCurve(to: p(16, 74), control1: p(33, 116), control2: p(16, 99))
      path.addCurve(to: p(35, 30), control1: p(16, 55), control2: p(28, 45))
      path.addCurve(to: p(50, 53), control1: p(39, 44), control2: p(45, 50))
      path.addCurve(to: p(50, 4), control1: p(48, 36), control2: p(43, 22))
    } else {
      path.move(to: p(50, 58))
      path.addCurve(to: p(68, 93), control1: p(57, 71), control2: p(68, 78))
      path.addCurve(to: p(50, 113), control1: p(68, 105), control2: p(60, 113))
      path.addCurve(to: p(32, 93), control1: p(40, 113), control2: p(32, 105))
      path.addCurve(to: p(43, 68), control1: p(32, 83), control2: p(40, 77))
      path.addCurve(to: p(50, 79), control1: p(45, 74), control2: p(48, 77))
      path.addCurve(to: p(50, 58), control1: p(50, 72), control2: p(47, 66))
    }
    path.closeSubpath()
    return path
  }
}

struct Flame: View {
  let lit: Bool
  var body: some View {
    ZStack {
      FlameShape(inner: false).fill(LinearGradient(
        colors: lit ? [hex(0xFFB547), hex(0xFF5A36)] : [hex(0x6E6A78), hex(0x4A4654)],
        startPoint: .top, endPoint: .bottom))
      FlameShape(inner: true).fill(LinearGradient(
        colors: lit ? [hex(0xFFF3A6), hex(0xFFC23D)] : [hex(0x8C8896), hex(0x6E6A78)],
        startPoint: .top, endPoint: .bottom))
    }
    .aspectRatio(100.0 / 120.0, contentMode: .fit)
  }
}

struct CheckMark: Shape {
  func path(in r: CGRect) -> Path {
    var p = Path()
    p.move(to: CGPoint(x: r.minX + r.width * 0.21, y: r.minY + r.height * 0.52))
    p.addLine(to: CGPoint(x: r.minX + r.width * 0.42, y: r.minY + r.height * 0.72))
    p.addLine(to: CGPoint(x: r.minX + r.width * 0.80, y: r.minY + r.height * 0.30))
    return p
  }
}

/// Bolinha do dia. No fundo Volt os tons são mais escuros para manter o contraste (mesmo significado).
struct DayDot: View {
  let state: String
  let onVolt: Bool
  let size: CGFloat
  var body: some View {
    let fill: Color? = {
      switch state {
      case "done": return onVolt ? hex(0xD9530B) : hex(0xFF8A3D)
      case "frozen": return onVolt ? hex(0x2F7FD8) : hex(0x8FD3FF)
      default: return nil
      }
    }()
    ZStack {
      if let f = fill {
        Circle().fill(f)
      } else if state == "today" {
        Circle().strokeBorder(onVolt ? ink : volt, style: StrokeStyle(lineWidth: 2, dash: [3, 2.5]))
      } else {
        Circle().strokeBorder(onVolt ? ink.opacity(0.25) : paper.opacity(0.25), lineWidth: 2)
      }
      if state == "done" {
        CheckMark().stroke(onVolt ? paper : ink, style: StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
          .frame(width: size * 0.62, height: size * 0.62)
      }
    }
    .frame(width: size, height: size)
  }
}

struct StreakWidgetEntryView: View {
  @Environment(\.widgetFamily) var family
  let entry: StreakEntry
  /// Só para renderizar prévias fora do WidgetKit (imagem do seletor do Android, provas de tela).
  var forceMedium: Bool? = nil
  private var isMedium: Bool { forceMedium ?? (family == .systemMedium) }

  private var v: StreakView { entry.view }
  private var done: Bool { v.doneToday }
  private var fg: Color { done ? ink : paper }
  private var muted: Color { done ? ink.opacity(0.62) : hex(0xB8B4C2) }
  private var number: String? { v.streak.map(String.init) }
  private var unit: String {
    guard let n = v.streak else { return v.pt ? "sem sequência ainda" : "no streak yet" }
    return v.pt ? (n == 1 ? "dia seguido" : "dias seguidos") : (n == 1 ? "day in a row" : "days in a row")
  }
  private var status: String {
    if done { return v.pt ? "Lição de hoje feita" : "Today's lesson done" }
    if let s = v.streak, s > 0 { return v.pt ? "Pratique hoje" : "Practice today" }
    return v.pt ? "Comece sua sequência" : "Start your streak"
  }
  private var letters: [String] { v.pt ? ["S", "T", "Q", "Q", "S", "S", "D"] : ["M", "T", "W", "T", "F", "S", "S"] }

  private func hero(num: CGFloat, flame: CGFloat) -> some View {
    VStack(spacing: 1) {
      HStack(alignment: .center, spacing: 5) {
        Flame(lit: done).frame(height: number == nil ? flame * 1.3 : flame)
        if let n = number {
          Text(n).font(.system(size: num, weight: .heavy, design: .rounded)).foregroundColor(fg)
            .minimumScaleFactor(0.5).lineLimit(1)
        }
      }
      Text(unit).font(.system(size: 11, weight: .semibold)).foregroundColor(muted).lineLimit(1)
    }
  }

  private func dots(_ size: CGFloat) -> some View {
    HStack(spacing: 0) {
      ForEach(0..<7, id: \.self) { i in
        DayDot(state: v.week[i], onVolt: done, size: size)
        if i < 6 { Spacer(minLength: 2) }
      }
    }
  }

  private var pill: some View {
    HStack(spacing: 5) {
      if done {
        CheckMark().stroke(volt, style: StrokeStyle(lineWidth: 2.2, lineCap: .round, lineJoin: .round)).frame(width: 12, height: 12)
      }
      Text(status).font(.system(size: 13, weight: .bold)).lineLimit(1).minimumScaleFactor(0.8)
    }
    .foregroundColor(volt)
    .frame(maxWidth: .infinity)
    .padding(.vertical, 7)
    .background(RoundedRectangle(cornerRadius: 14).fill(done ? ink : volt.opacity(0.12)))
  }

  var body: some View {
    Group {
      if isMedium {
        HStack(spacing: 12) {
          hero(num: 60, flame: 50).frame(width: 118)
          VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 0) {
              ForEach(0..<7, id: \.self) { i in
                Text(letters[i]).font(.system(size: 10, weight: .bold)).foregroundColor(muted).frame(width: 20)
                if i < 6 { Spacer(minLength: 2) }
              }
            }
            dots(20)
            pill.padding(.top, 2)
            if let n = v.next {
              (Text(v.pt ? "Próximo: " : "Next: ").foregroundColor(muted) + Text(n).foregroundColor(fg).bold())
                .font(.system(size: 12)).lineLimit(1)
            }
          }
        }
      } else {
        VStack(spacing: 8) {
          Spacer(minLength: 0)
          hero(num: 48, flame: 40)
          Spacer(minLength: 0)
          dots(15)
          pill
        }
      }
    }
    .widgetURL(URL(string: "queizy://"))
    .modifier(WidgetBackground(color: done ? volt : ink))
  }
}

/// iOS 17+ exige containerBackground; no 16 o fundo vai por baixo.
struct WidgetBackground: ViewModifier {
  let color: Color
  func body(content: Content) -> some View {
    if #available(iOSApplicationExtension 17.0, *) {
      content.containerBackground(color, for: .widget)
    } else {
      content.padding(14).background(color)
    }
  }
}

@main
struct StreakWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "StreakWidget", provider: StreakProvider()) { entry in
      StreakWidgetEntryView(entry: entry)
    }
    .configurationDisplayName("Queizy")
    .description(deviceIsPt() ? "Sua sequência, a semana e a lição do dia." : "Your streak, your week and today's lesson.")
    .supportedFamilies([.systemSmall, .systemMedium])
  }
}
