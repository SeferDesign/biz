import SwiftUI

struct OverviewView: View {
    var body: some View {
        Loaded(load: { api in try await api.get("/dashboard") as Dashboard }) { summary in
            PageScroll {
                if let triage = summary.triage { TriageCard(triage: triage) }
                FinanceCards(summary: summary)
                TrailingChart(summary: summary)
                RecentInvoices(invoices: summary.recentInvoices)
            }
        }
        .navigationTitle("Overview")
    }
}

// MARK: Triage

private struct TriageCard: View {
    @Environment(AppSession.self) private var session
    let triage: Triage
    private let maxRows = 5
    @State private var error: String?

    var body: some View {
        SectionCard(title: "Triage", note: triage.attentionCount > 0
                    ? "\(triage.attentionCount) \(triage.attentionCount == 1 ? "item needs" : "items need") attention"
                    : "Nothing needs attention") {
            VStack(alignment: .leading, spacing: 16) {
                ForEach(triage.failedRules) { rule in
                    HStack(alignment: .top) {
                        Label("\(rule.name): \(rule.lastError ?? "failed")", systemImage: "exclamationmark.triangle.fill")
                            .font(.subheadline)
                            .foregroundStyle(Theme.danger)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        dismissButton(rule.dismissKey, label: "\(rule.name) error")
                    }
                    .padding(10)
                    .background(Theme.danger.opacity(0.12), in: .rect(cornerRadius: 10))
                }
                AdaptiveGrid(minimum: 300) {
                    group("Drafts to send", icon: "doc.badge.ellipsis", tint: Theme.warning, count: triage.drafts.count, total: triage.drafts.total) {
                        ForEach(triage.drafts.items.prefix(maxRows)) { item in
                            invoiceRow(item, secondary: "\(item.label) · \(Format.day(item.date))")
                        }
                        more(triage.drafts.count)
                    }
                    group("Unpaid after \(triage.overdueAfterDays) days", icon: "exclamationmark.triangle", tint: Theme.danger,
                          count: triage.overdue.count, total: triage.overdue.total) {
                        ForEach(triage.overdue.items.prefix(maxRows)) { item in
                            invoiceRow(item, secondary: "\(item.label) · \(item.daysOld ?? 0) days old")
                        }
                        more(triage.overdue.count)
                    }
                    group("Upcoming", icon: "calendar.badge.clock", tint: Theme.info, count: triage.scheduledCount, total: nil) {
                        ForEach(triage.scheduled.prefix(maxRows)) { item in scheduledRow(item) }
                        more(triage.scheduledCount)
                    }
                }
                if triage.dismissedCount > 0 {
                    Button("Restore \(triage.dismissedCount) dismissed", systemImage: "arrow.uturn.backward") { Task { await restore() } }
                        .font(.footnote)
                }
            }
        }
        .alert("Couldn’t update triage", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(error ?? "")
        }
    }

    private func dismissButton(_ key: String?, label: String) -> some View {
        Group {
            if let key {
                Button { Task { await dismiss(key) } } label: { Image(systemName: "xmark") }
                    .buttonStyle(.borderless)
                    .foregroundStyle(.secondary)
                    .accessibilityLabel("Dismiss \(label)")
            }
        }
    }

    private func dismiss(_ key: String) async {
        await change { try await $0.writeData("POST", "/triage/dismissals", body: TriageDismissInput(itemKey: key)) }
    }

    /// Brings every dismissed item back (the web app's "Restore dismissed"); no record is touched.
    private func restore() async {
        await change { try await $0.action("DELETE", "/triage/dismissals") }
    }

    private func change(_ call: (APIClient) async throws -> Data) async {
        guard let api = session.api else { return }
        do {
            _ = try await call(api)
            session.didChangeData()
        } catch APIError.unauthorized {
            session.signOut()
        } catch is CancellationError {
        } catch {
            self.error = error.localizedDescription
        }
    }

    @ViewBuilder
    private func group<Rows: View>(_ title: String, icon: String, tint: Color, count: Int, total: Double?, @ViewBuilder rows: () -> Rows) -> some View {
        if count > 0 {
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Label(title, systemImage: icon).font(.subheadline.weight(.semibold)).foregroundStyle(tint)
                    Spacer()
                    Text("\(count)").font(.caption.weight(.medium)).padding(.horizontal, 8).padding(.vertical, 2)
                        .background(.fill.tertiary, in: .capsule)
                }
                if let total { Text("\(Format.money(total)) total").font(.caption).foregroundStyle(.secondary) }
                rows()
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(.fill.quaternary, in: .rect(cornerRadius: 16))
        }
    }

    private func invoiceRow(_ item: Triage.Item, secondary: String) -> some View {
        HStack(alignment: .top) {
            RouteLink(route: .invoice(item.id)) {
                MoneyRow(primary: item.clientName ?? "Client \(item.clientId.map(String.init) ?? "—")", secondary: secondary,
                         amount: Format.money(item.amount, currency: item.currency))
            }
            .buttonStyle(.plain)
            dismissButton(item.dismissKey, label: "invoice \(item.label)")
        }
    }

    private func scheduledRow(_ item: Triage.Scheduled) -> some View {
        let content = MoneyRow(
            primary: item.clientName ?? item.name ?? "Scheduled",
            secondary: "\(Format.day(item.date))\(item.time.map { " \(Format.clock($0))" } ?? "") · \(item.delivery == "send" ? "sends automatically" : "draft")",
            amount: Format.money(item.amount, currency: item.currency)
        )
        return HStack(alignment: .top) {
            if item.kind == "invoice" {
                RouteLink(route: .invoice(item.id)) { content }.buttonStyle(.plain)
            } else {
                content
            }
            dismissButton(item.dismissKey, label: item.clientName ?? item.name ?? "scheduled item")
        }
    }

    @ViewBuilder
    private func more(_ count: Int) -> some View {
        if count > maxRows {
            Text("and \(count - maxRows) more").font(.caption).foregroundStyle(.secondary)
        }
    }
}

// MARK: Finance

private struct FinanceCards: View {
    let summary: Dashboard

    private var month: Int { Int(summary.asOf.dropFirst(5).prefix(2)) ?? 1 }
    private var yearRecord: YearRecord? { summary.yearRecords.first { $0.year == summary.year } }

    var body: some View {
        AdaptiveGrid(minimum: 300) {
            StatCard(title: "Receivable", value: Format.money(summary.openInvoices?.total), systemImage: "wallet.bifold", tint: Theme.warning,
                     badge: nil) {
                CardLine(label: "Outstanding balance", value: "\(summary.openInvoices?.count ?? 0) \(summary.openInvoices?.count == 1 ? "invoice" : "invoices")")
            }
            periodCard(
                title: Format.monthName(month),
                icon: "calendar",
                revenue: summary.monthlyRevenue[String(format: "%04d-%02d", summary.year, month)] ?? 0,
                expenses: summary.monthlyExpenses[String(format: "%04d-%02d", summary.year, month)] ?? 0,
                goal: yearRecord?.goal(forMonth: month),
                projected: nil,
                route: nil
            )
            periodCard(
                title: String(summary.year),
                icon: "calendar.badge.clock",
                revenue: summary.yearRevenue,
                expenses: summary.yearExpenses,
                goal: yearRecord?.goalYear,
                projected: Finance.annualRunRate(total: summary.yearRevenueToDate, year: summary.year, asOf: summary.asOf),
                route: yearRecord == nil ? nil : .year(summary.year)
            )
        }
    }

    @ViewBuilder
    private func periodCard(title: String, icon: String, revenue: Double, expenses: Double, goal: Double?, projected: Double?, route: Route?) -> some View {
        let progress = (goal ?? 0) > 0 ? Int((revenue / goal! * 100).rounded()) : nil
        let card = StatCard(title: title, value: Format.money(revenue), systemImage: icon, tint: Theme.info,
                            badge: progress.map { "\($0)% of goal" } ?? "no goal") {
            VStack(spacing: 6) {
                if let projected { CardLine(label: "Projected", value: Format.money(projected)) }
                CardLine(label: "Expenses", value: Format.money(expenses))
                CardLine(label: "Net", value: Format.money(revenue - expenses), valueColor: revenue - expenses < 0 ? Theme.danger : Theme.success, bold: true)
            }
        }
        if let route {
            NavigationLink(value: route) { card }.buttonStyle(.plain)
        } else {
            card
        }
    }
}

private struct TrailingChart: View {
    let summary: Dashboard

    var body: some View {
        let months = Finance.trailingMonths(5, endingAt: summary.asOf)
        let rows = months.map { month in
            Finance.MonthlyRow(
                month: month,
                revenue: summary.monthlyRevenue[month.key] ?? 0,
                expenses: summary.monthlyExpenses[month.key] ?? 0,
                goal: summary.yearRecords.first { $0.year == month.year }?.goal(forMonth: month.month)
            )
        }
        SectionCard(title: "Trailing 5 months", note: "Revenue and expenses, with the monthly goal") {
            FinanceChart(rows: rows, description: "Revenue, expenses and goals for the trailing 5 months")
        }
    }
}

private struct RecentInvoices: View {
    let invoices: [Invoice]

    var body: some View {
        SectionCard(title: "Recent invoices") {
            if invoices.isEmpty {
                Text("No invoices yet.").foregroundStyle(.secondary)
            } else {
                VStack(spacing: 0) {
                    ForEach(invoices) { invoice in
                        RouteLink(route: .invoice(invoice.id)) { InvoiceRow(invoice: invoice) }
                            .buttonStyle(.plain)
                        if invoice.id != invoices.last?.id { Divider() }
                    }
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 6)
                .background(.fill.quaternary, in: .rect(cornerRadius: 16))
            }
        }
    }
}
