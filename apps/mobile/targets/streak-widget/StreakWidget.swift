// Widget da sequência (Queizy 2.0.4). Só lê o retrato que o app grava no App Group
// (apps/mobile/lib/streakWidget.ts, chave "streak_widget_snapshot"); nunca fala com o servidor.
// A regra da virada do dia e os textos são os mesmos do Android (lib/streakWidget.ts: dayView, widgetTexts).
import SwiftUI
import WidgetKit

private let appGroup = "group.com.hubacademy.charlotte"
private let snapshotKey = "streak_widget_snapshot"

private let tinta = Color(red: 0x16 / 255, green: 0x13 / 255, blue: 0x1F / 255)
private let volt = Color(red: 0xDC / 255, green: 0xFF / 255, blue: 0x4A / 255)
private let papel = Color(red: 0xFA / 255, green: 0xF7 / 255, blue: 0xF0 / 255)
private let cinza = Color(red: 0xB8 / 255, green: 0xB4 / 255, blue: 0xC2 / 255)
private let fundoPilula = Color(red: 0x2A / 255, green: 0x26 / 255, blue: 0x33 / 255)

struct StreakSnapshot: Decodable {
  let day: String
  let streak: Int
  let practicedToday: Bool
  let lang: String
}

struct StreakView {
  let streak: Int?
  let doneToday: Bool
  let pt: Bool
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
  let f = DateFormatter()
  f.locale = Locale(identifier: "en_US_POSIX")
  f.timeZone = TimeZone(identifier: "UTC")
  f.dateFormat = "yyyy-MM-dd"
  guard let a = f.date(from: from), let b = f.date(from: to) else { return 99 }
  return Int((b.timeIntervalSince(a) / 86400).rounded())
}

private func deviceIsPt() -> Bool {
  (Locale.preferredLanguages.first ?? "").lowercased().hasPrefix("pt")
}

func readSnapshot() -> StreakSnapshot? {
  guard let raw = UserDefaults(suiteName: appGroup)?.string(forKey: snapshotKey),
        let data = raw.data(using: .utf8) else { return nil }
  return try? JSONDecoder().decode(StreakSnapshot.self, from: data)
}

/// Mesmo dia: como está. Dia seguinte: sequência vale, lição pendente. 2 dias ou mais: sem número.
func dayView(_ snap: StreakSnapshot?, at date: Date) -> StreakView {
  guard let s = snap else { return StreakView(streak: nil, doneToday: false, pt: deviceIsPt()) }
  let pt = s.lang == "pt"
  let diff = daysBetween(s.day, localDay(date))
  if diff <= 0 { return StreakView(streak: s.streak, doneToday: s.practicedToday, pt: pt) }
  if diff == 1 { return StreakView(streak: s.streak, doneToday: false, pt: pt) }
  return StreakView(streak: nil, doneToday: false, pt: pt)
}

struct StreakEntry: TimelineEntry {
  let date: Date
  let view: StreakView
}

struct StreakProvider: TimelineProvider {
  func placeholder(in context: Context) -> StreakEntry {
    StreakEntry(date: Date(), view: StreakView(streak: 7, doneToday: true, pt: deviceIsPt()))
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
      entries.append(StreakEntry(date: midnight.addingTimeInterval(1), view: dayView(snap, at: midnight.addingTimeInterval(1))))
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
        colors: lit ? [Color(red: 1, green: 0.71, blue: 0.28), Color(red: 1, green: 0.35, blue: 0.21)]
                    : [Color(red: 0.43, green: 0.42, blue: 0.47), Color(red: 0.29, green: 0.27, blue: 0.33)],
        startPoint: .top, endPoint: .bottom))
      FlameShape(inner: true).fill(LinearGradient(
        colors: lit ? [Color(red: 1, green: 0.95, blue: 0.65), Color(red: 1, green: 0.76, blue: 0.24)]
                    : [Color(red: 0.55, green: 0.53, blue: 0.59), Color(red: 0.43, green: 0.42, blue: 0.47)],
        startPoint: .top, endPoint: .bottom))
    }
    .aspectRatio(100.0 / 120.0, contentMode: .fit)
  }
}

struct StreakWidgetEntryView: View {
  let entry: StreakEntry

  private var texts: (number: String, unit: String, status: String) {
    let v = entry.view
    let n = v.streak ?? 0
    let unit = v.pt ? (n == 1 ? "dia" : "dias") : (n == 1 ? "day" : "days")
    if v.doneToday { return (String(n), unit, v.pt ? "Lição de hoje feita" : "Today's lesson done") }
    if let s = v.streak, s > 0 { return (String(n), unit, v.pt ? "Pratique hoje" : "Practice today") }
    return (v.streak == nil ? "" : "0", v.streak == nil ? "" : unit, v.pt ? "Comece sua sequência" : "Start your streak")
  }

  var body: some View {
    let t = texts
    let lit = entry.view.doneToday
    VStack(alignment: .leading, spacing: 0) {
      HStack(alignment: .center, spacing: 8) {
        Flame(lit: lit).frame(height: 44)
        if !t.number.isEmpty {
          VStack(alignment: .leading, spacing: -2) {
            Text(t.number).font(.system(size: 36, weight: .heavy, design: .rounded)).foregroundColor(papel)
              .minimumScaleFactor(0.6).lineLimit(1)
            Text(t.unit).font(.system(size: 13, weight: .medium)).foregroundColor(cinza)
          }
        }
        Spacer(minLength: 0)
      }
      Spacer(minLength: 6)
      HStack(spacing: 4) {
        if lit { Image(systemName: "checkmark").font(.system(size: 11, weight: .heavy)) }
        Text(t.status).font(.system(size: 13, weight: .bold)).lineLimit(2).minimumScaleFactor(0.8)
          .multilineTextAlignment(.center)
      }
      .foregroundColor(lit ? tinta : volt)
      .frame(maxWidth: .infinity)
      .padding(.vertical, 7)
      .padding(.horizontal, 6)
      .background(RoundedRectangle(cornerRadius: 14).fill(lit ? volt : fundoPilula))
    }
    .widgetURL(URL(string: "queizy://"))
    .modifier(WidgetBackground())
  }
}

/// iOS 17+ exige containerBackground; no 16 o fundo vai por baixo.
struct WidgetBackground: ViewModifier {
  func body(content: Content) -> some View {
    if #available(iOSApplicationExtension 17.0, *) {
      content.containerBackground(tinta, for: .widget)
    } else {
      content.padding(14).background(tinta)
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
    .description(deviceIsPt() ? "Sua sequência e a lição do dia." : "Your streak and today's lesson.")
    .supportedFamilies([.systemSmall])
  }
}
