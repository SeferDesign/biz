import Charts
import SwiftUI

/// Revenue and expenses per month as side-by-side bars, with the monthly goal as a dashed line.
struct FinanceChart: View {
    let rows: [Finance.MonthlyRow]
    var description: String
    /// Monthly run rate, drawn as a thin line across the chart.
    var average: Double?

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
                BarMark(x: .value("Month", row.month.label), y: .value("Amount", row.revenue))
                    .foregroundStyle(by: .value("Series", "Revenue"))
                    .position(by: .value("Series", "Revenue"))
                BarMark(x: .value("Month", row.month.label), y: .value("Amount", row.expenses))
                    .foregroundStyle(by: .value("Series", "Expenses"))
                    .position(by: .value("Series", "Expenses"))
                if let goal = row.goal {
                    LineMark(x: .value("Month", row.month.label), y: .value("Amount", goal), series: .value("Line", "Goal"))
                        .foregroundStyle(Theme.goal)
                        .lineStyle(StrokeStyle(lineWidth: 2, dash: [4, 3]))
                }
            }
        }
        .chartForegroundStyleScale(["Revenue": Theme.revenue, "Expenses": Theme.expenses])
        .chartYAxis {
            AxisMarks { value in
                AxisGridLine()
                AxisValueLabel {
                    if let amount = value.as(Double.self) { Text(Format.compactMoney(amount)) }
                }
            }
        }
        .frame(height: 220)
        .accessibilityLabel(description)
        .accessibilityChartDescriptor(FinanceChartDescriptor(rows: rows, title: description))
    }
}

private struct FinanceChartDescriptor: AXChartDescriptorRepresentable {
    let rows: [Finance.MonthlyRow]
    let title: String

    func makeChartDescriptor() -> AXChartDescriptor {
        let x = AXCategoricalDataAxisDescriptor(title: "Month", categoryOrder: rows.map(\.month.longLabel))
        let top = max(rows.map { max($0.revenue, $0.expenses) }.max() ?? 1, 1)
        let y = AXNumericDataAxisDescriptor(title: "Amount", range: 0...top, gridlinePositions: []) { Format.money($0) }
        func series(_ name: String, _ value: @escaping (Finance.MonthlyRow) -> Double) -> AXDataSeriesDescriptor {
            AXDataSeriesDescriptor(name: name, isContinuous: false, dataPoints: rows.map { AXDataPoint(x: $0.month.longLabel, y: value($0)) })
        }
        return AXChartDescriptor(title: title, summary: nil, xAxis: x, yAxis: y, additionalAxes: [],
                                 series: [series("Revenue", \.revenue), series("Expenses", \.expenses)])
    }
}
