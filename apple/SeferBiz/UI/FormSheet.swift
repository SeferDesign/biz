import SeferBrand
import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

/// What a form edits: a new record (optionally with something preset, like a vendor), or an existing one.
struct FormTarget<Record: Sendable>: Identifiable {
    let id = UUID()
    var record: Record?
    var presetId: Int?

    init(record: Record? = nil, presetId: Int? = nil) {
        self.record = record
        self.presetId = presetId
    }
}

struct FormConfirmation {
    let title: String
    let message: String
    let button: String
}

/// The frame every form shares: Cancel and Save, a Save row at the bottom (the toolbar's Save can scroll out of reach on a
/// short screen), the server's error message, a Done button above the keyboard, and a reload of every screen after a save.
struct FormSheet<Content: View>: View {
    @Environment(AppSession.self) private var session
    @Environment(\.dismiss) private var dismiss

    let title: String
    let saveLabel: String
    var canSave = true
    /// A problem the form already knows about (a list that did not load).
    var message: String?
    /// Asks before saving, for a save that cannot be taken back (emailing an invoice).
    var confirmation: FormConfirmation?
    let save: (APIClient) async throws -> Void
    @ViewBuilder let content: Content

    @State private var isSaving = false
    @State private var error: String?
    @State private var isConfirming = false

    var body: some View {
        NavigationStack {
            Form {
                content

                if let text = error ?? message {
                    Section { Label(text, icon: "triangle-alert").foregroundStyle(Theme.danger) }
                }

                Section {
                    Button { attemptSave() } label: {
                        HStack {
                            Spacer()
                            if isSaving { ProgressView() } else { Text(saveLabel).fontWeight(.semibold) }
                            Spacer()
                        }
                    }
                    .disabled(!canSave || isSaving)
                }
            }
            .formStyle(.grouped)
            #if os(iOS)
            .scrollDismissesKeyboard(.interactively)
            #endif
            .navigationTitle(title)
            .inlineTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                #if os(iOS)
                ToolbarItemGroup(placement: .keyboard) {
                    Spacer()
                    Button("Done") { UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil) }
                }
                #endif
                ToolbarItem(placement: .confirmationAction) {
                    if isSaving { ProgressView() } else { Button("Save") { attemptSave() }.disabled(!canSave) }
                }
            }
        }
        #if os(macOS)
        .frame(minWidth: 480, minHeight: 540)
        #endif
        .confirmationDialog(confirmation?.title ?? "", isPresented: $isConfirming, titleVisibility: .visible) {
            Button(confirmation?.button ?? "Continue") { Task { await run() } }
        } message: {
            Text(confirmation?.message ?? "")
        }
    }

    private func attemptSave() {
        if confirmation != nil { isConfirming = true } else { Task { await run() } }
    }

    private func run() async {
        guard canSave, !isSaving, let api = session.api else { return }
        isSaving = true
        error = nil
        defer { isSaving = false }
        do {
            try await save(api)
            session.didChangeData()
            dismiss()
        } catch APIError.unauthorized {
            session.signOut()
        } catch is CancellationError {
        } catch {
            self.error = error.localizedDescription
        }
    }
}

// MARK: Fields

/// A text field for amounts and rates (a decimal keyboard on iOS).
struct NumberField: View {
    let title: String
    @Binding var text: String
    var prompt: String?

    var body: some View {
        LabeledContent(title) {
            TextField(title, text: $text, prompt: Text(prompt ?? "0.00"))
                .multilineTextAlignment(.trailing)
                #if os(iOS)
                .keyboardType(.decimalPad)
                #endif
                .labelsHidden()
        }
    }
}

/// A choice from a fixed list, with a value outside the list (an older record's) kept selectable.
struct OptionPicker: View {
    let title: String
    @Binding var selection: String
    let options: [String]
    var noneLabel: String?

    private var all: [String] { selection.isEmpty || options.contains(selection) ? options : options + [selection] }

    var body: some View {
        Picker(title, selection: $selection) {
            if let noneLabel { Text(noneLabel).tag("") }
            ForEach(all, id: \.self) { Text($0).tag($0) }
        }
    }
}

/// Picks one of the vendors.
struct VendorPicker: View {
    @Environment(AppSession.self) private var session
    @Binding var selection: Int?
    @State private var vendors: [Vendor] = []

    var body: some View {
        Picker("Vendor", selection: $selection) {
            Text("Choose…").tag(Int?.none)
            ForEach(vendors) { Text($0.name).tag(Int?.some($0.id)) }
        }
        .task {
            guard let api = session.api, let list: [Vendor] = try? await api.get("/vendors") else { return }
            vendors = list.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
        }
    }
}

/// Picks one of the clients, or none.
struct ClientPicker: View {
    @Environment(AppSession.self) private var session
    let title: String
    @Binding var selection: Int?
    var noneLabel = "Choose…"
    var excluding: Int?
    @State private var clients: [Client] = []

    var body: some View {
        Picker(title, selection: $selection) {
            Text(noneLabel).tag(Int?.none)
            ForEach(clients) { Text($0.displayName).tag(Int?.some($0.id)) }
        }
        .task {
            guard let api = session.api, let list: [Client] = try? await api.get("/clients") else { return }
            clients = list.filter { $0.id != excluding }
                .sorted { $0.displayName.localizedCaseInsensitiveCompare($1.displayName) == .orderedAscending }
        }
    }
}
