import FamilyTree, { type FamilyNode } from "./components/FamilyTree";
import "./App.css";

const sampleFamily: FamilyNode = {
  id: "1",
  name: "عبدالله",
  children: [
    {
      id: "2",
      name: "محمد",
      children: [
        {
          id: "5",
          name: "أحمد",
          children: [
            { id: "9", name: "سارة" },
            { id: "10", name: "خالد" },
          ],
        },
        {
          id: "6",
          name: "فيصل",
          children: [
            { id: "11", name: "نورة" },
            { id: "12", name: "عمر" },
            { id: "13", name: "ريم" },
          ],
        },
      ],
    },
    {
      id: "3",
      name: "سعيد",
      children: [
        {
          id: "7",
          name: "منى",
          children: [
            { id: "14", name: "لينا" },
            { id: "15", name: "يوسف" },
          ],
        },
      ],
    },
    {
      id: "4",
      name: "فاطمة",
      children: [
        { id: "8", name: "طارق" },
        { id: "16", name: "هند" },
      ],
    },
  ],
};

function App() {
  return (
    <div className="page">
      <header className="page-header">
        <h1>شجرة العائلة</h1>
        <p>مكوّن FamilyTree مبني بـ React + TypeScript + SVG</p>
      </header>
      <main className="tree-wrap">
        <FamilyTree
          data={sampleFamily}
          label="شجرة عائلة عبدالله"
          onNodeClick={(node) => console.log("clicked:", node.name)}
        />
      </main>
    </div>
  );
}

export default App;
