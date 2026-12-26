import Charts
import QuickLook
import SwiftUI
import SeferBrand
import SeferUI

struct YearsView: View {
    @State private var creating: FormTarget<YearRecord>?

    var body: some View {
        MasterDetail(emptyTitle: "Select a year", emptyImage: "calendar") { selection in
            Loaded(load: { api in try await api.get("/years") as [YearRecord] }) { years in
                List(years.sorted { $0.year > $1.year }, selection: selection) { year in
                    NavigationLink(value: Route.year(year.year)) {
                        VStack(alignment: .leading, spacing: 6) {
                            HStack {
                                Text(String(year.year)).font(BrandFont.sized(16, .title3, weight: .semibold))
                                Spacer()
                                Text(Format.money(year.incomeTotal)).monospacedDigit().font(Theme.rowTitle)
                            }
                            HStack {
                                Text("Goal \(Format.money(year.goalYear)) · \(Format.percent(year.taxrate)) tax")
                                Spacer()
                                Text("\(Format.money(year.expensesTotal)) expenses").monospacedDigit()
                            }
                            .font(Theme.tiny)
                            .foregroundStyle(Theme.secondary)
                        }
                        .padding(.vertical, 2)
                        .accessibilityElement(children: .combine)
                    }
                }
                .toolbar {
                    ToolbarItem(placement: .primaryAction) {
                        Button("New Year", icon: "plus") {
                            let latest = years.map(\.year).max() ?? (Calendar.current.component(.year, from: Date()) - 1)
                            creating = FormTarget(presetId: latest + 1)
                        }
                    }
                }
            }
            .navigationTitle("Years")
        }
        .sheet(item: $creating) { YearFormView(target: $0) }
    }
}

private struct YearBundle: Sendable {
    let year: YearRecord
    let income: YearIncome
    let expenses: YearExpenses
    let vendors: [Vendor]
    let schedule: ScheduleC
}

struct YearDetailView: View {
    let year: Int
    @State private var editing: FormTarget<YearRecord>?

    var body: some View {
        Loaded(reloadID: year, load: { api in
            async let record: YearRecord = api.get("/years/\(year)")
            async let income: YearIncome = api.get("/years/\(year)/income")
            async let expenses: YearExpenses = api.get("/years/\(year)/expenses")
            async let vendors: [Vendor] = api.get("/vendors")
            async let schedule: ScheduleC = api.get("/years/\(year)/schedule-c")
            return try await YearBundle(year: record, income: income, expenses: expenses, vendors: vendors, schedule: schedule)
        }) { bundle in
            YearDetailContent(bundle: bundle)
                .toolbar {
                    ToolbarItem(placement: .primaryAction) {
                        Button("Edit", icon: "pencil") { editing = FormTarget(record: bundle.year) }
                    }
                }
        }
        .sheet(item: $editing) { YearFormView(target: $0) }
        .navigationTitle(String(year))
        .inlineTitle()
    }
}

private struct YearDetailContent: View {
    let bundle: YearBundle
    @State private var showAllIncome = false
    @State private var showAllExpenses = false

    private var record: YearRecord { bundle.year }
    private var asOf: String { record.asOf ?? "\(record.year)-12-31" }

    var body: some View {
        let monthly = Finance.monthlyRows(months: Finance.calendarMonths(record.year), invoices: bundle.income.invoices,
                                          expenses: bundle.expenses.expenses, years: [record])
        let expensesToDate = bundle.expenses.expenses.filter { ($0.date ?? "") <= asOf }
        let expenseMonths = Finance.monthlyRows(months: Finance.calendarMonths(record.year), expenses: expensesToDate)
        let income = record.incomeToDate ?? 0
        let isCurrent = String(asOf.prefix(4)) == String(record.year)
        let projected = isCurrent ? Finance.annualRunRate(total: income, year: record.year, asOf: asOf) : nil
        let categories = Finance.categoryTotals(expenses: expensesToDate, vendors: bundle.vendors)

        PageScroll {
            AdaptiveGrid(minimum: 150) {
                StatCard(title: "Paid income", value: Format.money(record.incomeTotal), icon: "circle-arrow-down", tint: Theme.revenue)
                StatCard(title: "Expenses", value: Format.money(record.expensesTotal), icon: "circle-arrow-up", tint: Theme.expenses)
                StatCard(title: "Net income", value: Format.money(record.netIncome), icon: "equal", tint: Theme.info)
                if let projected { StatCard(title: "Projected run rate", value: Format.money(projected), icon: "chart-line", tint: Theme.info) }
                StatCard(title: "Tax rate", value: Format.percent(record.taxrate), icon: "percent", tint: Theme.warning)
                StatCard(title: "Estimated tax", value: Format.money(record.taxOwed), icon: "landmark", tint: Theme.warning)
                StatCard(title: "Annual goal", value: Format.money(record.goalYear), icon: "target", tint: Theme.goal)
            }

            SectionCard(title: "Monthly", note: "Average is the monthly revenue run rate from income collected to date") {
                FinanceChart(rows: monthly, description: "Monthly revenue, expenses and goals for \(record.year)",
                             average: Finance.monthlyRunRate(total: income, year: record.year, asOf: asOf))
            }

            SectionCard(title: "Quarterly tax estimates", note: "Based on IRS estimated-tax payment periods: January – March, April – May, June – August, September – December.") {
                AdaptiveGrid(minimum: 200) {
                    ForEach(Finance.quarterlyTaxes(monthly, taxRate: record.taxrate)) { quarter in
                        StatCard(title: "Quarter \(quarter.number)", value: Format.money(quarter.paymentEstimate)) {
                            VStack(spacing: 6) {
                                Text("\(quarter.firstMonth) – \(quarter.lastMonth)").font(Theme.tiny).foregroundStyle(Theme.secondary)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                CardLine(label: "Income", value: Format.money(quarter.income))
                                CardLine(label: "Tax estimate", value: Format.money(quarter.taxEstimate))
                                CardLine(label: "Payment estimate*", value: Format.money(quarter.paymentEstimate), bold: true)
                            }
                        }
                    }
                }
            }

            ScheduleCCard(year: record.year, report: bundle.schedule)

            SectionCard(title: "Expenses by category", note: "To date") {
                if categories.isEmpty {
                    Text("No expenses to date.").foregroundStyle(Theme.secondary)
                } else {
                    CategoryDonut(categories: categories, year: record.year)
                }
            }

            SectionCard(title: "Expenses by month", note: "To date; average is the monthly run rate") {
                ExpenseMonthsChart(rows: expenseMonths, average: Finance.monthlyRunRate(
                    total: expensesToDate.filter { !$0.planned }.reduce(0) { $0 + ($1.cost ?? 0) }, year: record.year, asOf: asOf))
            }

            SectionCard(title: "Paid invoices by client") {
                if bundle.income.clients.isEmpty {
                    Text("No client invoices were paid this year.").foregroundStyle(Theme.secondary)
                } else {
                    rows {
                        ForEach(bundle.income.clients) { client in
                            NavigationLink(value: Route.client(client.id)) {
                                MoneyRow(primary: client.name, secondary: "\(client.invoiceCount) invoices paid", amount: Format.money(client.total))
                            }
                            .buttonStyle(.plain)
                            Hairline()
                        }
                    }
                }
            }

            SectionCard(title: "Paid invoices", note: bundle.income.total.map { "\(Format.money($0)) · \(bundle.income.invoices.count) invoices" }) {
                let shown = showAllIncome ? bundle.income.invoices : Array(bundle.income.invoices.prefix(15))
                rows {
                    ForEach(shown) { invoice in
                        NavigationLink(value: Route.invoice(invoice.id)) {
                            MoneyRow(primary: invoice.clientLabel, secondary: invoice.description?.nilIfBlank,
                                     tertiary: "\(invoice.label) · paid \(Format.day(invoice.paiddate ?? invoice.date))",
                                     amount: Format.money(invoice.amount, currency: invoice.currency))
                        }
                        .buttonStyle(.plain)
                        Hairline()
                    }
                }
                if bundle.income.invoices.count > 15 {
                    Button(showAllIncome ? "Show fewer" : "Show all \(bundle.income.invoices.count)") { showAllIncome.toggle() }
                }
            }

            SectionCard(title: "Expenses", note: bundle.expenses.total.map { "\(Format.money($0)) · \(bundle.expenses.expenses.count) expenses" }) {
                let shown = showAllExpenses ? bundle.expenses.expenses : Array(bundle.expenses.expenses.prefix(15))
                rows {
                    ForEach(shown) { expense in
                        NavigationLink(value: Route.expense(expense.id)) {
                            MoneyRow(primary: expense.name ?? Format.emptyValue, secondary: expense.account?.nilIfBlank,
                                     tertiary: Format.day(expense.date), amount: Format.money(expense.cost),
                                     badge: expense.planned ? "planned" : nil)
                        }
                        .buttonStyle(.plain)
                        Hairline()
                    }
                }
                if bundle.expenses.expenses.count > 15 {
                    Button(showAllExpenses ? "Show fewer" : "Show all \(bundle.expenses.expenses.count)") { showAllExpenses.toggle() }
                }
            }
        }
    }

    private func rows<Rows: View>(@ViewBuilder _ content: () -> Rows) -> some View {
        LazyVStack(spacing: 0) { content() }
            .padding(.horizontal, 14)
            .padding(.vertical, 6)
            .cardSurface()
    }
}

private struct ScheduleCCard: View {
    @Environment(AppSession.self) private var session
    let year: Int
    let report: ScheduleC
    @State private var csvURL: URL?
    @State private var csvError: String?

    private var note: String {
        (["To date"] + report.excluded.map { "\(Format.money($0.amount)) \($0.reason) left out" }).joined(separator: " · ")
    }

    var body: some View {
        SectionCard(title: "Schedule C", note: note) {
            VStack(spacing: 8) {
                CardLine(label: "1 · Gross receipts", value: Format.money(report.grossReceipts))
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
            Button("CSV", icon: "file-down") { Task { await loadCSV() } }
        }
        .quickLookPreview($csvURL)
        .alert("Couldn’t open the CSV", isPresented: Binding(get: { csvError != nil }, set: { if !$0 { csvError = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(csvError ?? "")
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

private struct CategoryDonut: View {
    let categories: [Finance.CategoryTotal]
    let year: Int

    private func color(_ index: Int) -> Color { Theme.palette[index % Theme.palette.count] }

    var body: some View {
        let total = categories.reduce(0) { $0 + $1.value }
        ViewThatFits(in: .horizontal) {
            HStack(alignment: .top, spacing: 24) { chart; legend(total: total) }
            VStack(spacing: 16) { chart; legend(total: total) }
        }
    }

    private var chart: some View {
        Chart(Array(categories.enumerated()), id: \.element.id) { index, item in
            SectorMark(angle: .value("Spent", item.value), innerRadius: .ratio(0.62), angularInset: 1.5)
                .foregroundStyle(color(index))
                .cornerRadius(3)
        }
        .frame(width: 200, height: 200)
        .accessibilityLabel("Expenses by category for \(year)")
        .accessibilityValue(categories.map { "\($0.name) \(Format.money($0.value))" }.joined(separator: ", "))
    }

    private func legend(total: Double) -> some View {
        VStack(spacing: 8) {
            ForEach(Array(categories.enumerated()), id: \.element.id) { index, item in
                HStack {
                    Circle().fill(color(index)).frame(width: 10, height: 10).accessibilityHidden(true)
                    Text(item.name)
                    Spacer(minLength: 8)
                    Text(Format.money(item.value)).monospacedDigit()
                    Text(String(format: "%.0f%%", total > 0 ? item.value / total * 100 : 0)).foregroundStyle(Theme.secondary).frame(minWidth: 36, alignment: .trailing)
                }
                .font(Theme.small)
                .accessibilityElement(children: .combine)
            }
        }
        .frame(maxWidth: 420)
    }
}

private struct ExpenseMonthsChart: View {
    let rows: [Finance.MonthlyRow]
    let average: Double?

    var body: some View {
        Chart {
            if let average {
                RuleMark(y: .value("Average", average))
                    .foregroundStyle(Theme.revenue.opacity(0.6))
                    .lineStyle(StrokeStyle(lineWidth: 1))
                    .annotation(position: .top, alignment: .trailing) {
                        Text("Average \(Format.compactMoney(average))").font(Theme.tiny).foregroundStyle(Theme.secondary)
                    }
            }
            ForEach(rows) { row in
                BarMark(x: .value("Month", row.month.label), y: .value("Expenses", row.expenses)).foregroundStyle(Theme.expenses)
            }
        }
        .chartYAxis {
            AxisMarks { value in
                AxisGridLine()
                AxisValueLabel { if let amount = value.as(Double.self) { Text(Format.compactMoney(amount)) } }
            }
        }
        .frame(height: 200)
        .accessibilityLabel("Expenses by month")
        .accessibilityValue(rows.map { "\($0.month.longLabel) \(Format.money($0.expenses))" }.joined(separator: ", "))
    }
}
