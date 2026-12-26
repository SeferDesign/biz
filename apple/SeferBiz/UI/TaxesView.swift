import QuickLook
import SwiftUI
import SeferBrand
import SeferUI

/// Schedule C figures, the Stripe summary and the checklist for one year, as on the web's Taxes page.
struct TaxesView: View {
    @State private var selected: Int?

    var body: some View {
        Loaded(load: { api in try await api.get("/years") as [YearRecord] }) { years in
            // A year that has not started has nothing to file.
            let past = years.map(\.year).filter { $0 <= Calendar.current.component(.year, from: Date()) }.sorted(by: >)
            if let year = selected ?? Finance.defaultTaxYear(past, today: Date()) {
                Loaded(reloadID: year, load: { api in try await api.get("/years/\(year)/schedule-c") as ScheduleC }) { report in
                    TaxReport(year: year, report: report)
                }
                .toolbar {
                    ToolbarItem(placement: .primaryAction) {
                        Picker("Year", selection: Binding(get: { year }, set: { selected = $0 })) {
                            ForEach(past, id: \.self) { Text(String($0)).tag($0) }
                        }
                        .pickerStyle(.menu)
                    }
                }
            } else {
                Text("No years yet.").foregroundStyle(Theme.secondary)
            }
        }
        .navigationTitle("Taxes")
    }
}

private struct TaxReport: View {
    @Environment(AppSession.self) private var session
    let year: Int
    let report: ScheduleC
    @State private var csvURL: URL?
    @State private var csvError: String?

    private var note: String {
        (["To date"] + report.excluded.map { "\(Format.money($0.amount)) \($0.reason) left out" }).joined(separator: " · ")
    }

    var body: some View {
        PageScroll {
            if report.stripe.status == "unavailable" {
                Label("Stripe unavailable, so these figures leave it out.", icon: "triangle-alert").foregroundStyle(Theme.warning)
            }
            SectionCard(title: "Schedule C", note: note) {
                schedule
                Button("CSV", icon: "file-down") { Task { await loadCSV() } }
            }
            if report.stripe.status == "ok" {
                SectionCard(title: "Stripe") {
                    VStack(spacing: 8) {
                        CardLine(label: "Charges (compare with 1099-K)", value: Format.money(report.stripe.charges))
                        CardLine(label: "Processing fees from clients", value: Format.money(report.processingFees))
                        CardLine(label: "Stripe fees", value: Format.money(report.stripe.fees))
                        CardLine(label: "Refunds", value: Format.money(report.stripe.refunds))
                    }
                    .padding(14)
                    .cardSurface()
                }
            }
            SectionCard(title: "Checklist") {
                if report.checklist.isEmpty { Text("Nothing to check.").foregroundStyle(Theme.secondary) }
                ForEach(report.checklist) { group in
                    Text(group.title).font(Theme.rowTitle).foregroundStyle(Theme.primary).accessibilityAddTraits(.isHeader)
                    LazyVStack(spacing: 0) {
                        ForEach(Array(group.items.enumerated()), id: \.offset) { _, item in
                            row(item)
                            Hairline()
                        }
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 6)
                    .cardSurface()
                }
            }
        }
        .quickLookPreview($csvURL)
        .alert("Couldn’t open the CSV", isPresented: Binding(get: { csvError != nil }, set: { if !$0 { csvError = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(csvError ?? "")
        }
    }

    private var schedule: some View {
        VStack(spacing: 8) {
            CardLine(label: "1 · Gross receipts", value: Format.money(report.grossReceipts))
            if report.returns != 0 { CardLine(label: "2 · Returns and allowances", value: Format.money(report.returns)) }
            ForEach(report.lines) { line in
                Hairline()
                CardLine(label: "\(line.line) · \(line.label)\(line.line == "24b" ? " (50%)" : "")", value: Format.money(line.amount))
                // TurboTax asks for each "Other expense" separately.
                if line.line == "27b" {
                    ForEach(line.categories) { category in
                        CardLine(label: category.category, value: Format.money(category.amount)).padding(.leading, 16)
                    }
                }
            }
            Hairline()
            CardLine(label: "28 · Total expenses", value: Format.money(report.totalExpenses), bold: true)
            CardLine(label: "29 · Tentative profit or loss", value: Format.money(report.netProfit), bold: true)
        }
        .padding(14)
        .cardSurface()
    }

    @ViewBuilder private func row(_ item: ScheduleC.Item) -> some View {
        let content = MoneyRow(primary: item.label, secondary: item.detail, amount: Format.money(item.amount))
        if let route = item.record.flatMap(route) {
            NavigationLink(value: route) { content }.buttonStyle(.plain)
        } else {
            content
        }
    }

    private func route(_ record: ScheduleC.Item.Record) -> Route? {
        switch record.type {
        case "vendor": .vendor(record.id)
        case "expense": .expense(record.id)
        case "invoice": .invoice(record.id)
        default: nil
        }
    }

    private func loadCSV() async {
        guard let api = session.api else { return }
        do {
            let data = try await api.getData("/years/\(year)/schedule-c/csv")
            let url = FileManager.default.temporaryDirectory.appending(path: "\(year)schedulec.csv")
            try data.write(to: url, options: .atomic)
            csvURL = url
        } catch {
            csvError = error.localizedDescription
        }
    }
}
